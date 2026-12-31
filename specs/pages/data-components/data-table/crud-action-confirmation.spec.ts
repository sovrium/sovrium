/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import {
  captureCliCommand,
  cleanupTempConfigFile,
  createTempConfigFile,
} from '@/specs/fixtures/cli'
import { waitForIslandReady } from '@/specs/fixtures/island'
import type { Locator, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for a `crud` action that asks for its own confirmation, on a grid.
 *
 * Source: src/domain/models/app/pages/components/action-operations.ts
 *   (`CrudActionSchema.confirm`, `CrudActionSchema.confirmMessage`)
 *
 * Source story: docs/user-stories/as-developer/pages/data-components/data-table.md
 *   → US-PAGES-DATA-COMPONENTS-DATA-TABLE-ACTION-CONFIRM
 *
 * These criteria extend the row-action and bulk-action confirm criteria of
 * interactions-and-configuration.spec.ts. The dialog is the one an item-level `confirm` already
 * opens (`row-confirm-dialog.tsx`): an `alertdialog` named by the prompt, its confirm button
 * carrying the action label, its cancel button the page-language "Annuler". The bulk bar asks
 * inline and answers with "Confirmer".
 */

// ── A crud action that asks for its own confirmation ─────────────────────────
//
// `confirm: true` and `confirmMessage` are accepted INSIDE a `crud` action, as a prompt shown
// before the action runs. Every surface that runs the action honours the action's own request, in
// the page's language. The item-level `confirm` works beside it.

/** An editorial desk on French pages, every grid over the same `posts` table. */
const editorialDeskApp = {
  name: 'redaction',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      name: 'posts',
      fields: [
        { name: 'title', type: 'single-line-text' },
        { name: 'author', type: 'single-line-text' },
      ],
    },
  ],
  pages: [
    {
      name: 'articles',
      path: '/articles',
      access: ['admin'],
      meta: { lang: 'fr-FR', title: 'Articles', description: 'Les articles du blog' },
      components: [
        {
          type: 'table',
          dataSource: {
            table: 'posts',
            sort: [{ field: 'updated_at', direction: 'desc' }],
            pagination: { pageSize: 25, style: 'numbered' },
          },
          columns: [
            { field: 'title', label: 'Titre' },
            {
              type: 'actions',
              actions: [
                {
                  label: 'Supprimer',
                  variant: 'destructive',
                  action: {
                    type: 'crud',
                    operation: 'delete',
                    table: 'posts',
                    confirm: true,
                    confirmMessage: 'Supprimer cet article ? Cette action est définitive.',
                  },
                },
              ],
            },
          ],
          onRowClick: { type: 'navigate', path: '/editor/posts/$record.id' },
        },
      ],
    },
    {
      name: 'brouillons',
      path: '/brouillons',
      access: ['admin'],
      meta: { lang: 'fr-FR', title: 'Brouillons', description: 'Les brouillons en cours' },
      components: [
        {
          type: 'table',
          dataSource: { table: 'posts', sort: [{ field: 'title', direction: 'asc' }] },
          columns: [
            { field: 'title', label: 'Titre' },
            {
              type: 'actions',
              actions: [
                {
                  label: 'Supprimer',
                  variant: 'destructive',
                  action: { type: 'crud', operation: 'delete', table: 'posts', confirm: true },
                },
              ],
            },
          ],
        },
      ],
    },
    {
      name: 'archives',
      path: '/archives',
      access: ['admin'],
      meta: { lang: 'fr-FR', title: 'Archives', description: 'Les articles archivés' },
      components: [
        {
          type: 'table',
          dataSource: { table: 'posts', sort: [{ field: 'title', direction: 'asc' }] },
          columns: [
            { field: 'title', label: 'Titre' },
            {
              type: 'actions',
              actions: [
                {
                  label: 'Supprimer',
                  variant: 'destructive',
                  confirm: 'Supprimer cet article archivé ?',
                  action: { type: 'crud', operation: 'delete', table: 'posts' },
                },
              ],
            },
          ],
        },
      ],
    },
    {
      name: 'tri',
      path: '/tri',
      access: ['admin'],
      meta: { lang: 'fr-FR', title: 'Tri des articles', description: 'Trier les articles' },
      components: [
        {
          type: 'table',
          dataSource: { table: 'posts', sort: [{ field: 'title', direction: 'asc' }] },
          columns: [
            { field: 'title', label: 'Titre' },
            { field: 'author', label: 'Auteur' },
          ],
          selection: { mode: 'multiple', showCheckboxes: true },
          bulkActions: [
            {
              label: 'Supprimer la sélection',
              action: {
                type: 'crud',
                operation: 'delete',
                table: 'posts',
                confirm: true,
                confirmMessage: 'Supprimer {count} articles ?',
              },
            },
          ],
        },
      ],
    },
    {
      name: 'editor',
      path: '/editor/posts/:id',
      access: ['admin'],
      meta: { lang: 'fr-FR', title: 'Éditeur', description: 'Modifier un article' },
      components: [{ type: 'text', element: 'h1', content: 'Modifier un article' }],
    },
  ],
} as const

const EDITORIAL_POSTS = [
  "INSERT INTO posts (id, title, author) VALUES (41, 'Bilan de la saison des vendanges', 'Claire Martin')",
  "INSERT INTO posts (id, title, author) VALUES (42, 'Ouverture du nouvel atelier à Lyon', 'Hugo Bernard')",
  "INSERT INTO posts (id, title, author) VALUES (43, 'Portrait de nos maîtres de chai', 'Claire Martin')",
]

const EDITORIAL_PROMPT = 'Supprimer cet article ? Cette action est définitive.'

/** Which posts are still live, by title, in id order. */
const livePostTitles = async (
  executeQuery: (sql: string) => Promise<{ rows: Record<string, unknown>[] }>
) =>
  (await executeQuery('SELECT title FROM posts WHERE deleted_at IS NULL ORDER BY id')).rows.map(
    (row) => row['title']
  )

/** Every write the page sends to the API, so a negative is read off the wire. */
const recordWrites = (page: Page): string[] => {
  const writes: string[] = []
  page.on('request', (request) => {
    if (request.method() !== 'GET' && new URL(request.url()).pathname.startsWith('/api/tables')) {
      writes.push(`${request.method()} ${new URL(request.url()).pathname}`)
    }
  })
  return writes
}

/** Opens a grid page and presses Supprimer on the row holding `title`. */
const pressRowDelete = async (page: Page, path: string, title: string): Promise<void> => {
  await page.goto(path)
  await waitForIslandReady(page, '[data-island="table"]')
  await page
    .getByRole('row', { name: new RegExp(title) })
    .getByRole('button', { name: 'Supprimer', exact: true })
    .click()
}

/** The same desk with a record sheet whose footer Supprimer asks inside its crud action. */
const editorialSheetApp = {
  ...editorialDeskApp,
  pages: [
    {
      name: 'fiche',
      path: '/fiche',
      access: ['admin'],
      meta: { lang: 'fr-FR', title: 'Fiche article', description: "La fiche d'un article" },
      components: [
        {
          type: 'sheet',
          id: 'post-detail',
          role: 'region',
          props: { title: "Fiche de l'article" },
          dataSource: { table: 'posts' },
          recordFields: [{ name: 'title', type: 'single-line-text' }],
          actions: [
            {
              label: 'Supprimer',
              action: {
                type: 'crud',
                operation: 'delete',
                table: 'posts',
                confirm: true,
                confirmMessage: 'Supprimer cet article ? Cette action est définitive.',
              },
            },
          ],
        },
      ],
    },
  ],
} as const

// ── A record sheet whose footer runs a crud action ──────────────────────────
//
// The footer asks the question a crud action declares (-123), and answering it runs the action
// against the record the sheet shows: a delete removes it and takes its row out of the grid the
// sheet was opened from, an update writes the action's data onto it. A footer runs nothing it
// cannot run, so a `create` — no form, no new record to fill — is refused when the config is read.

const PUBLISH_TITLE = 'Publier cet article ?'

/** The two crud actions a review desk puts in a post's footer. */
const reviewSheetActions = [
  {
    label: 'Publier',
    confirm: {
      title: PUBLISH_TITLE,
      message: 'Il sera visible de tous les lecteurs du blog.',
    },
    action: {
      type: 'crud',
      operation: 'update',
      table: 'posts',
      data: { status: 'Publié' },
    },
  },
  {
    label: 'Supprimer',
    action: {
      type: 'crud',
      operation: 'delete',
      table: 'posts',
      confirm: true,
      confirmMessage: 'Supprimer cet article ? Cette action est définitive.',
    },
  },
] as const

/** A footer that would create a post from a sheet that already shows one. */
const duplicateFooter = [
  {
    label: 'Dupliquer',
    action: {
      type: 'crud',
      operation: 'create',
      table: 'posts',
      data: { status: 'Brouillon' },
    },
  },
] as const

/** The same footer deleting instead: the positive control of the refusal. */
const deleteOnlyFooter = [
  {
    label: 'Supprimer',
    action: { type: 'crud', operation: 'delete', table: 'posts', confirm: true },
  },
] as const

/** A French review desk: a grid of posts whose row opens the post's sheet. */
const reviewDeskApp = (
  footer:
    | typeof reviewSheetActions
    | typeof duplicateFooter
    | typeof deleteOnlyFooter = reviewSheetActions
) =>
  ({
    name: 'revue',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    tables: [
      {
        name: 'posts',
        fields: [
          { name: 'title', type: 'single-line-text' },
          { name: 'author', type: 'single-line-text' },
          { name: 'status', type: 'single-line-text' },
        ],
      },
    ],
    pages: [
      {
        name: 'revue',
        path: '/revue',
        access: ['admin'],
        meta: { lang: 'fr-FR', title: 'Revue', description: 'Les articles à relire' },
        components: [
          {
            type: 'table',
            dataSource: { table: 'posts', sort: [{ field: 'title', direction: 'asc' }] },
            columns: [
              { field: 'title', label: 'Titre' },
              { field: 'status', label: 'Statut' },
            ],
            onRowClick: { action: 'openSheet', component: 'fiche-article' },
          },
          {
            type: 'sheet',
            id: 'fiche-article',
            role: 'region',
            props: { title: "Fiche de l'article" },
            dataSource: { table: 'posts' },
            recordFields: [{ name: 'title', type: 'single-line-text' }],
            actions: footer,
          },
        ],
      },
    ],
  }) as const

const REVIEW_POSTS = [
  "INSERT INTO posts (id, title, author, status) VALUES (41, 'Bilan de la saison des vendanges', 'Claire Martin', 'Brouillon')",
  "INSERT INTO posts (id, title, author, status) VALUES (42, 'Ouverture du nouvel atelier à Lyon', 'Hugo Bernard', 'Brouillon')",
  "INSERT INTO posts (id, title, author, status) VALUES (43, 'Portrait de nos maîtres de chai', 'Claire Martin', 'Brouillon')",
]

/** Opens the review grid and the sheet of the post titled `title`, by its row. */
const openReviewSheet = async (page: Page, title: string) => {
  await page.goto('/revue')
  await waitForIslandReady(page, '[data-island="table"]')
  await page.getByRole('row', { name: new RegExp(title) }).click()
  const sheet = page.getByRole('region', { name: "Fiche de l'article" })
  await expect(sheet.getByRole('button', { name: 'Supprimer', exact: true })).toBeEnabled()
  return sheet
}

// ── A bulk action's visual weight ───────────────────────────────────────────
//
// A bulk action takes the row action's `variant` vocabulary, is drawn as a row action of that
// variant is, carries it as `data-variant`, and a destructive one answers its confirmation in the
// destructive tone, as the built-in Delete does: « Delete » for forty selected invoices is not
// drawn like « Mark as paid ».

/** A billing desk: one grid of invoices with row actions and bulk actions of each weight. */
const billingDeskApp = (bulkActions: readonly Record<string, unknown>[]) => ({
  name: 'billing-desk',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      name: 'invoices',
      fields: [
        { name: 'customer', type: 'single-line-text' as const },
        { name: 'status', type: 'single-line-text' as const },
      ],
    },
  ],
  pages: [
    {
      name: 'invoices',
      path: '/invoices',
      access: ['admin'],
      meta: { lang: 'en-US', title: 'Invoices', description: 'Open invoices' },
      components: [
        {
          type: 'table',
          dataSource: { table: 'invoices', sort: [{ field: 'customer', direction: 'asc' }] },
          columns: [
            { field: 'customer', label: 'Customer' },
            { field: 'status', label: 'Status' },
            {
              type: 'actions',
              actions: [
                {
                  label: 'Remind',
                  variant: 'secondary',
                  action: {
                    type: 'crud',
                    operation: 'update',
                    table: 'invoices',
                    data: { status: 'Reminded' },
                  },
                },
                {
                  label: 'Delete',
                  variant: 'destructive',
                  action: { type: 'crud', operation: 'delete', table: 'invoices' },
                },
              ],
            },
          ],
          selection: { mode: 'multiple', showCheckboxes: true },
          bulkActions,
        },
      ],
    },
  ],
})

const OPEN_INVOICES = [
  "INSERT INTO invoices (id, customer, status) VALUES (7, 'Atelier Durand', 'Sent')",
  "INSERT INTO invoices (id, customer, status) VALUES (8, 'Boulangerie Petit', 'Sent')",
  "INSERT INTO invoices (id, customer, status) VALUES (9, 'Cave des Remparts', 'Overdue')",
]

/**
 * The paint of a control at rest, to compare two buttons drawn in one weight.
 * The pointer is taken off the controls first (the one last clicked, or one
 * drawn in its place, is still hovered), and the colours are read once their
 * transitions have ended, never on the way from one state to the other.
 */
const paintOf = async (control: Locator) => {
  await control.page().mouse.move(0, 0)
  return control.evaluate(async (element) => {
    await Promise.allSettled(element.getAnimations().map((animation) => animation.finished))
    const style = getComputedStyle(element)
    return { background: style.backgroundColor, ink: style.color, border: style.borderColor }
  })
}

/** The statuses of the three invoices, in id order. */
const statuses = async (
  executeQuery: (sql: string) => Promise<{ rows: Record<string, unknown>[] }>
) =>
  (await executeQuery('SELECT status FROM invoices ORDER BY id')).rows.map((row) => row['status'])

/** The billing desk whose bar offers Mark as paid, its `confirm` as its author wrote it (APP-PAGES-DATATABLE-167). */
const markAsPaidDesk = (confirm: Readonly<Record<string, unknown>>) =>
  billingDeskApp([
    {
      label: 'Mark as paid',
      ...confirm,
      action: { type: 'crud', operation: 'update', table: 'invoices', data: { status: 'Paid' } },
    },
  ])

/** `sovrium validate` run on `config`, written to a temporary file. */
const validateDesk = async (config: object) => {
  const configPath = await createTempConfigFile(JSON.stringify(config), 'json')
  try {
    return await captureCliCommand('validate', [configPath])
  } finally {
    await cleanupTempConfigFile(configPath)
  }
}

test.describe('US-PAGES-DATA-COMPONENTS-DATA-TABLE-ACTION-CONFIRM: Crud action confirmation', () => {
  test(
    'APP-PAGES-DATATABLE-117: a row action whose crud action sets confirm and confirmMessage asks in an alert dialog showing that message before it runs',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: an editor on the French articles grid, whose Supprimer carries the
      // confirmation inside its crud action, exactly as a real config writes it
      await startServerWithSchema(editorialDeskApp)
      await createAuthenticatedAdmin()
      await executeQuery(EDITORIAL_POSTS)

      // WHEN: she presses Supprimer on the harvest review
      await pressRowDelete(page, '/articles', 'Bilan de la saison des vendanges')

      // THEN: an alert dialog asks first, named by the authored French message
      const dialog = page.getByRole('alertdialog', { name: EDITORIAL_PROMPT })
      await expect(dialog).toBeVisible()
      await expect(dialog.getByRole('button', { name: 'Supprimer', exact: true })).toBeVisible()
      await expect(dialog.getByRole('button', { name: 'Annuler', exact: true })).toBeVisible()

      // AND: pressing the button neither left the grid for the row's editor nor deleted anything
      await expect(page).toHaveURL('/articles')
      expect(await livePostTitles(executeQuery)).toEqual([
        'Bilan de la saison des vendanges',
        'Ouverture du nouvel atelier à Lyon',
        'Portrait de nos maîtres de chai',
      ])
    }
  )

  test(
    'APP-PAGES-DATATABLE-118: cancelling the confirmation of a crud action that asks for it deletes nothing',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the editor has asked to delete the harvest review and is shown the question
      await startServerWithSchema(editorialDeskApp)
      await createAuthenticatedAdmin()
      await executeQuery(EDITORIAL_POSTS)
      const writes = recordWrites(page)
      await pressRowDelete(page, '/articles', 'Bilan de la saison des vendanges')
      const dialog = page.getByRole('alertdialog', { name: EDITORIAL_PROMPT })
      await expect(dialog).toBeVisible()

      // WHEN: she answers Annuler
      await dialog.getByRole('button', { name: 'Annuler', exact: true }).click()

      // THEN: the question closes and the row is still in the grid
      await expect(dialog).toBeHidden()
      await expect(
        page.getByRole('row', { name: /Bilan de la saison des vendanges/ })
      ).toBeVisible()

      // AND: no write reached the API, and the post is not soft-deleted
      expect(writes).toEqual([])
      const stored = await executeQuery('SELECT deleted_at FROM posts WHERE id = 41')
      expect(stored.rows).toHaveLength(1)
      expect(stored.rows[0]?.deleted_at).toBeNull()
    }
  )

  test(
    'APP-PAGES-DATATABLE-119: confirming the question of a crud action that asks for it deletes that row and only that row',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the editor has asked to delete the Lyon workshop post and is shown the question
      await startServerWithSchema(editorialDeskApp)
      await createAuthenticatedAdmin()
      await executeQuery(EDITORIAL_POSTS)
      await pressRowDelete(page, '/articles', 'Ouverture du nouvel atelier à Lyon')
      const dialog = page.getByRole('alertdialog', { name: EDITORIAL_PROMPT })
      await expect(dialog).toBeVisible()

      // WHEN: she answers Supprimer
      await dialog.getByRole('button', { name: 'Supprimer', exact: true }).click()

      // THEN: the row leaves the grid while the other two stay
      await expect(page.getByRole('row', { name: /Ouverture du nouvel atelier/ })).toHaveCount(0)
      await expect(
        page.getByRole('row', { name: /Bilan de la saison des vendanges/ })
      ).toBeVisible()

      // AND: that post, and only that post, is soft-deleted
      await expect
        .poll(async () => {
          const rows = await executeQuery('SELECT id, deleted_at FROM posts ORDER BY id')
          return rows.rows.map((row) => [row['id'], row['deleted_at'] !== null])
        })
        .toEqual([
          [41, false],
          [42, true],
          [43, false],
        ])
    }
  )

  test(
    'APP-PAGES-DATATABLE-120: a crud action that sets confirm without a message still asks, in a default prompt, before it deletes',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the drafts grid, whose Supprimer sets confirm: true and names no message
      await startServerWithSchema(editorialDeskApp)
      await createAuthenticatedAdmin()
      await executeQuery(EDITORIAL_POSTS)
      const writes = recordWrites(page)

      // WHEN: the editor presses Supprimer on the cellar portrait
      await pressRowDelete(page, '/brouillons', 'Portrait de nos maîtres de chai')

      // THEN: an alert dialog asks before anything is deleted
      const dialog = page.getByRole('alertdialog')
      await expect(dialog).toBeVisible()
      expect(writes).toEqual([])
      expect(await livePostTitles(executeQuery)).toContain('Portrait de nos maîtres de chai')

      // WHEN: she confirms
      await dialog.getByRole('button', { name: 'Supprimer', exact: true }).click()

      // THEN: the post is soft-deleted
      await expect
        .poll(async () => livePostTitles(executeQuery))
        .toEqual(['Bilan de la saison des vendanges', 'Ouverture du nouvel atelier à Lyon'])
    }
  )

  test(
    'APP-PAGES-DATATABLE-121: a confirm declared on the action item beside a crud delete keeps asking its prompt and deletes once confirmed',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the archives grid, whose Supprimer carries its prompt on the item
      await startServerWithSchema(editorialDeskApp)
      await createAuthenticatedAdmin()
      await executeQuery(EDITORIAL_POSTS)

      // WHEN: the editor presses Supprimer on the harvest review
      await pressRowDelete(page, '/archives', 'Bilan de la saison des vendanges')

      // THEN: the item prompt asks
      const dialog = page.getByRole('alertdialog', { name: 'Supprimer cet article archivé ?' })
      await expect(dialog).toBeVisible()
      expect(await livePostTitles(executeQuery)).toContain('Bilan de la saison des vendanges')

      // WHEN: she confirms
      await dialog.getByRole('button', { name: 'Supprimer', exact: true }).click()

      // THEN: the post is soft-deleted
      await expect
        .poll(async () => livePostTitles(executeQuery))
        .toEqual(['Ouverture du nouvel atelier à Lyon', 'Portrait de nos maîtres de chai'])
    }
  )

  test(
    'APP-PAGES-DATATABLE-122: a bulk action whose crud action sets confirm and confirmMessage asks before deleting the selection',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the sorting grid, whose bulk Supprimer la sélection carries the
      // confirmation inside its crud action
      await startServerWithSchema(editorialDeskApp)
      await createAuthenticatedAdmin()
      await executeQuery(EDITORIAL_POSTS)
      const writes = recordWrites(page)
      await page.goto('/tri')
      await waitForIslandReady(page, '[data-island="table"]')
      const checkboxes = page.locator('tbody input[type="checkbox"]')

      // WHEN: the editor selects the first two posts and asks to delete them
      await checkboxes.nth(0).check()
      await checkboxes.nth(1).check()
      await page.getByRole('button', { name: 'Supprimer la sélection' }).click()

      // THEN: the authored question asks first, counting the selection, and nothing is deleted yet
      await expect(page.getByText('Supprimer 2 articles ?')).toBeVisible()
      expect(writes).toEqual([])
      expect(await livePostTitles(executeQuery)).toHaveLength(3)

      // WHEN: she confirms
      await page.getByRole('button', { name: 'Confirmer', exact: true }).click()

      // THEN: the two selected posts (the first two by title) are soft-deleted and the third is left
      await expect
        .poll(async () => livePostTitles(executeQuery))
        .toEqual(['Portrait de nos maîtres de chai'])
    }
  )

  test(
    'APP-PAGES-DATATABLE-123: a record sheet footer action whose crud action sets confirm and confirmMessage asks in an alert dialog showing that message, and cancelling sends nothing',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: an editor on the harvest review's sheet, whose footer Supprimer
      // carries the confirmation inside its crud action
      await startServerWithSchema(editorialSheetApp)
      await createAuthenticatedAdmin()
      await executeQuery(EDITORIAL_POSTS)
      const writes = recordWrites(page)
      await page.goto('/fiche?record=41')
      const sheet = page.getByRole('region', { name: "Fiche de l'article" })
      const press = sheet.getByRole('button', { name: 'Supprimer', exact: true })
      await expect(press).toBeEnabled()

      // WHEN: she presses Supprimer
      await press.click()

      // THEN: an alert dialog asks first, named by the authored French message
      const dialog = page.getByRole('alertdialog', { name: EDITORIAL_PROMPT })
      await expect(dialog).toBeVisible()
      expect(writes).toEqual([])

      // WHEN: she answers the dialog's other button, which cancels
      await dialog.getByRole('button').filter({ hasNotText: 'Supprimer' }).click()

      // THEN: the question closes, no write reached the API, and the post is still live
      await expect(dialog).toBeHidden()
      expect(writes).toEqual([])
      expect(await livePostTitles(executeQuery)).toContain('Bilan de la saison des vendanges')
    }
  )

  // Each of these boots the app on SQLite and then on PostgreSQL, or asserts a
  // boot refusal: an in-process server fixes its dialect when it is first
  // imported, so they run on a spawned one.
  test.describe('on a spawned server', () => {
    test.use({ serverMode: 'spawn' })

    test(
      'APP-PAGES-DATATABLE-124: confirming the question of a record sheet footer crud delete deletes the record it shows, closes the sheet and takes the row out of the grid behind it, on both database engines',
      { tag: ['@spec', '@domain:pages'] },
      async ({ startServerWithSchema, page, executeQuery, createAuthenticatedAdmin }) => {
        for (const dialect of ['sqlite', 'postgres'] as const) {
          // GIVEN: an editor on the French review desk, the Lyon workshop post's
          // sheet open from its row, and the question of its footer Supprimer asked
          await startServerWithSchema(reviewDeskApp(), { databaseEngine: dialect })
          await createAuthenticatedAdmin({ email: `claire-${dialect}@redaction.example` })
          await executeQuery(REVIEW_POSTS)
          const sheet = await openReviewSheet(page, 'Ouverture du nouvel atelier à Lyon')
          await sheet.getByRole('button', { name: 'Supprimer', exact: true }).click()
          const question = page.getByRole('alertdialog', { name: EDITORIAL_PROMPT })
          await expect(question, dialect).toBeVisible()

          // WHEN: she confirms
          await question.getByRole('button', { name: 'Supprimer', exact: true }).click()

          // THEN: that post, and only that post, is soft-deleted
          await expect
            .poll(async () => livePostTitles(executeQuery), { message: dialect })
            .toEqual(['Bilan de la saison des vendanges', 'Portrait de nos maîtres de chai'])

          // AND: the sheet of the deleted post closes
          await expect(sheet, dialect).toBeHidden()

          // AND: its row leaves the grid behind it while the other two stay, with no reload
          await expect(
            page.getByRole('row', { name: /Ouverture du nouvel atelier/ }),
            dialect
          ).toHaveCount(0)
          await expect(
            page.getByRole('row', { name: /Bilan de la saison des vendanges/ }),
            dialect
          ).toBeVisible()
          await expect(page, dialect).toHaveURL(/\/revue/)
        }
      }
    )

    test(
      'APP-PAGES-DATATABLE-125: confirming a record sheet footer crud update writes the action data onto the record it shows, and the grid behind it shows the new value, on both database engines',
      { tag: ['@spec', '@domain:pages'] },
      async ({ startServerWithSchema, page, executeQuery, createAuthenticatedAdmin }) => {
        for (const dialect of ['sqlite', 'postgres'] as const) {
          // GIVEN: the review desk, the harvest review's sheet open from its row
          await startServerWithSchema(reviewDeskApp(), { databaseEngine: dialect })
          await createAuthenticatedAdmin({ email: `hugo-${dialect}@redaction.example` })
          await executeQuery(REVIEW_POSTS)
          const sheet = await openReviewSheet(page, 'Bilan de la saison des vendanges')

          // WHEN: she presses Publier and confirms the question it asks
          await sheet.getByRole('button', { name: 'Publier', exact: true }).click()
          const question = page.getByRole('alertdialog', { name: PUBLISH_TITLE })
          await expect(question, dialect).toBeVisible()
          await question.getByRole('button', { name: 'Publier', exact: true }).click()

          // THEN: the post is published, and the other two are left as drafts
          await expect
            .poll(
              async () =>
                (await executeQuery('SELECT id, status FROM posts ORDER BY id')).rows.map((row) => [
                  row['id'],
                  row['status'],
                ]),
              { message: dialect }
            )
            .toEqual([
              [41, 'Publié'],
              [42, 'Brouillon'],
              [43, 'Brouillon'],
            ])

          // AND: the grid behind the sheet shows the post as published, with no reload
          await expect(
            page.getByRole('row', { name: /Bilan de la saison des vendanges/ }),
            dialect
          ).toContainText('Publié')
          await expect(
            page.getByRole('row', { name: /Portrait de nos maîtres de chai/ }),
            dialect
          ).toContainText('Brouillon')
        }
      }
    )

    test(
      'APP-PAGES-DATATABLE-126: a record sheet footer crud action with operation create is refused when the config is read, naming the footer action, and the same footer deleting is accepted',
      { tag: ['@spec', '@domain:pages'] },
      async ({ startServerWithSchema }) => {
        // GIVEN: a review desk whose sheet footer would create a post from a sheet
        // that already shows one — no form to fill, no record to act on
        // WHEN: the config is read
        const refusal = await startServerWithSchema(reviewDeskApp(duplicateFooter)).then(
          () => 'booted',
          (error: unknown) => String(error)
        )

        // THEN: it is refused, the message naming the operation and where it sits
        // — not merely any boot failure
        expect(refusal).toMatch(/operation: create/)
        expect(refusal).toMatch(/footer/i)

        // AND — THE POSITIVE CONTROL: the same sheet whose footer deletes boots,
        // so the refusal is about `create` and nothing else in the config
        await startServerWithSchema(reviewDeskApp(deleteOnlyFooter), { freshDatabase: true })
      }
    )

    test(
      'APP-PAGES-DATATABLE-ACTION-CONFIRM-REGRESSION: an editor deletes posts from French grids, each delete asking first whichever way its confirmation is declared',
      { tag: ['@regression', '@domain:pages'] },
      async ({ startServerWithSchema, page, executeQuery, createAuthenticatedAdmin }) => {
        await startServerWithSchema(editorialDeskApp)
        await createAuthenticatedAdmin()
        await executeQuery(EDITORIAL_POSTS)
        const writes = recordWrites(page)
        const dialog = page.getByRole('alertdialog', { name: EDITORIAL_PROMPT })

        await test.step('APP-PAGES-DATATABLE-117: the in-action confirmMessage asks in an alert dialog', async () => {
          await pressRowDelete(page, '/articles', 'Bilan de la saison des vendanges')
          await expect(dialog).toBeVisible()
          await expect(page).toHaveURL('/articles')
          expect(await livePostTitles(executeQuery)).toHaveLength(3)
        })

        await test.step('APP-PAGES-DATATABLE-118: Annuler deletes nothing', async () => {
          await dialog.getByRole('button', { name: 'Annuler', exact: true }).click()
          await expect(dialog).toBeHidden()
          await expect(
            page.getByRole('row', { name: /Bilan de la saison des vendanges/ })
          ).toBeVisible()
          expect(writes).toEqual([])
          expect(await livePostTitles(executeQuery)).toHaveLength(3)
        })

        await test.step('APP-PAGES-DATATABLE-119: Supprimer in the dialog deletes that row only', async () => {
          await pressRowDelete(page, '/articles', 'Bilan de la saison des vendanges')
          await dialog.getByRole('button', { name: 'Supprimer', exact: true }).click()
          await expect(
            page.getByRole('row', { name: /Bilan de la saison des vendanges/ })
          ).toHaveCount(0)
          await expect
            .poll(async () => livePostTitles(executeQuery))
            .toEqual(['Ouverture du nouvel atelier à Lyon', 'Portrait de nos maîtres de chai'])
        })

        await test.step('APP-PAGES-DATATABLE-120: confirm without a message still asks first', async () => {
          await pressRowDelete(page, '/brouillons', 'Portrait de nos maîtres de chai')
          const gate = page.getByRole('alertdialog')
          await expect(gate).toBeVisible()
          expect(await livePostTitles(executeQuery)).toHaveLength(2)
          await gate.getByRole('button', { name: 'Supprimer', exact: true }).click()
          await expect
            .poll(async () => livePostTitles(executeQuery))
            .toEqual(['Ouverture du nouvel atelier à Lyon'])
        })

        await test.step('APP-PAGES-DATATABLE-121: an item-level confirm keeps asking its prompt', async () => {
          await executeQuery(
            "INSERT INTO posts (id, title, author) VALUES (44, 'Notre cuvée de printemps', 'Hugo Bernard')"
          )
          await pressRowDelete(page, '/archives', 'Notre cuvée de printemps')
          const gate = page.getByRole('alertdialog', { name: 'Supprimer cet article archivé ?' })
          await expect(gate).toBeVisible()
          await gate.getByRole('button', { name: 'Supprimer', exact: true }).click()
          await expect
            .poll(async () => livePostTitles(executeQuery))
            .toEqual(['Ouverture du nouvel atelier à Lyon'])
        })

        await test.step('APP-PAGES-DATATABLE-122: a bulk crud action asks before deleting the selection', async () => {
          await executeQuery(
            "INSERT INTO posts (id, title, author) VALUES (45, 'Les vendanges en images', 'Claire Martin')"
          )
          await page.goto('/tri')
          await waitForIslandReady(page, '[data-island="table"]')
          const checkboxes = page.locator('tbody input[type="checkbox"]')
          await checkboxes.nth(0).check()
          await checkboxes.nth(1).check()
          await page.getByRole('button', { name: 'Supprimer la sélection' }).click()
          await expect(page.getByText('Supprimer 2 articles ?')).toBeVisible()
          expect(await livePostTitles(executeQuery)).toHaveLength(2)
          await page.getByRole('button', { name: 'Confirmer', exact: true }).click()
          await expect.poll(async () => livePostTitles(executeQuery)).toEqual([])
        })

        await test.step('APP-PAGES-DATATABLE-123: a record sheet footer crud action asks before it runs', async () => {
          await startServerWithSchema(editorialSheetApp, { freshDatabase: true })
          await createAuthenticatedAdmin()
          await executeQuery(EDITORIAL_POSTS)
          await page.goto('/fiche?record=41')
          const sheet = page.getByRole('region', { name: "Fiche de l'article" })
          await sheet.getByRole('button', { name: 'Supprimer', exact: true }).click()
          const gate = page.getByRole('alertdialog', { name: EDITORIAL_PROMPT })
          await expect(gate).toBeVisible()
          await gate.getByRole('button').filter({ hasNotText: 'Supprimer' }).click()
          await expect(gate).toBeHidden()
          expect(await livePostTitles(executeQuery)).toContain('Bilan de la saison des vendanges')
        })

        await test.step('APP-PAGES-DATATABLE-SHEET-CRUD-PENDING-REGRESSION + APP-PAGES-DATATABLE-126: a sheet footer crud create is refused when the config is read', async () => {
          const refusal = await startServerWithSchema(reviewDeskApp(duplicateFooter)).then(
            () => 'booted',
            (error: unknown) => String(error)
          )
          expect(refusal).toMatch(/operation: create/)
        })

        await test.step('APP-PAGES-DATATABLE-164: a bulk action variant a row action does not take is refused, naming the key', async () => {
          const refusal = await startServerWithSchema(
            billingDeskApp([
              {
                label: 'Export to accounting',
                variant: 'outline',
                action: {
                  type: 'crud',
                  operation: 'update',
                  table: 'invoices',
                  data: { status: 'Exported' },
                },
              },
            ])
          ).then(
            () => 'booted',
            (error: unknown) => String(error)
          )
          expect(refusal).toMatch(/variant/)
        })

        await test.step('APP-PAGES-DATATABLE-162: a bulk action variant is drawn as the row action of that variant', async () => {
          await startServerWithSchema(
            billingDeskApp([
              {
                label: 'Mark as paid',
                action: {
                  type: 'crud',
                  operation: 'update',
                  table: 'invoices',
                  data: { status: 'Paid' },
                },
              },
              {
                label: 'Send reminder',
                variant: 'secondary',
                action: {
                  type: 'crud',
                  operation: 'update',
                  table: 'invoices',
                  data: { status: 'Reminded' },
                },
              },
              {
                label: 'Delete selected',
                icon: 'trash',
                variant: 'destructive',
                confirm: 'Delete {count} invoices?',
                action: { type: 'crud', operation: 'delete', table: 'invoices' },
              },
            ]),
            { freshDatabase: true }
          )
          await createAuthenticatedAdmin()
          await executeQuery(OPEN_INVOICES)
          await page.goto('/invoices')
          await waitForIslandReady(page, '[data-island="table"]')
          const checkboxes = page.locator('tbody input[type="checkbox"]')
          await checkboxes.nth(0).check()
          await checkboxes.nth(1).check()
          const bar = page.locator('[data-slot="data-table-bulk-actions"]')
          await expect(bar).toBeVisible()
          const row = page.locator('tbody tr[data-row-id]').first()
          const bulkDelete = bar.getByRole('button', { name: 'Delete selected' })
          await expect(bulkDelete).toHaveAttribute('data-variant', 'destructive')
          expect(await paintOf(bulkDelete)).toEqual(
            await paintOf(row.getByRole('button', { name: 'Delete' }))
          )
          const bulkRemind = bar.getByRole('button', { name: 'Send reminder' })
          await expect(bulkRemind).toHaveAttribute('data-variant', 'secondary')
          expect(await paintOf(bulkRemind)).toEqual(
            await paintOf(row.getByRole('button', { name: 'Remind' }))
          )
          const markPaid = bar.getByRole('button', { name: 'Mark as paid' })
          await expect(markPaid).toHaveAttribute('data-variant', 'outline')
          expect(await paintOf(markPaid)).not.toEqual(await paintOf(bulkDelete))
        })

        await test.step('APP-PAGES-DATATABLE-163: a destructive bulk action asks in the built-in Delete tone', async () => {
          await startServerWithSchema(
            billingDeskApp([
              {
                label: 'Mark as paid',
                confirm: 'Mark {count} invoices as paid?',
                action: {
                  type: 'crud',
                  operation: 'update',
                  table: 'invoices',
                  data: { status: 'Paid' },
                },
              },
              {
                label: 'Cancel invoices',
                variant: 'destructive',
                confirm: {
                  message: 'Cancel {count} invoices?',
                  confirmLabel: 'Cancel them',
                  cancelLabel: 'Keep',
                },
                action: {
                  type: 'crud',
                  operation: 'update',
                  table: 'invoices',
                  data: { status: 'Cancelled' },
                },
              },
            ]),
            { freshDatabase: true }
          )
          await createAuthenticatedAdmin()
          await executeQuery(OPEN_INVOICES)
          await page.goto('/invoices')
          await waitForIslandReady(page, '[data-island="table"]')
          const checkboxes = page.locator('tbody input[type="checkbox"]')
          await checkboxes.nth(0).check()
          await checkboxes.nth(1).check()
          const bar = page.locator('[data-slot="data-table-bulk-actions"]')
          await bar.getByRole('button', { name: 'Delete', exact: true }).click()
          await expect(bar.getByText('Delete 2 records?')).toBeVisible()
          const deleteAnswer = await paintOf(
            bar.getByRole('button', { name: 'Delete', exact: true })
          )
          await bar.getByRole('button', { name: 'Cancel', exact: true }).click()
          await bar.getByRole('button', { name: 'Mark as paid' }).click()
          await expect(bar.getByText('Mark 2 invoices as paid?')).toBeVisible()
          expect(
            (await paintOf(bar.getByRole('button', { name: 'Confirm', exact: true }))).background
          ).not.toEqual(deleteAnswer.background)
          await bar.getByRole('button', { name: 'Cancel', exact: true }).click()
          await bar.getByRole('button', { name: 'Cancel invoices' }).click()
          await expect(bar.getByText('Cancel 2 invoices?')).toBeVisible()
          expect(
            (await paintOf(bar.getByRole('button', { name: 'Cancel them', exact: true })))
              .background
          ).toEqual(deleteAnswer.background)
        })

        /** Boot a bar of the given bulk actions, seed it and tick two invoices. */
        const tickTwo = async (bulk: readonly Record<string, unknown>[]) => {
          await startServerWithSchema(billingDeskApp(bulk), { freshDatabase: true })
          await createAuthenticatedAdmin()
          await executeQuery(OPEN_INVOICES)
          await page.goto('/invoices')
          await waitForIslandReady(page, '[data-island="table"]')
          const checkboxes = page.locator('tbody input[type="checkbox"]')
          await checkboxes.nth(0).check()
          await checkboxes.nth(1).check()
          return page.locator('[data-slot="data-table-bulk-actions"]')
        }

        await test.step('APP-PAGES-DATATABLE-165: a destructive bulk action with no confirm asks, answered by its label', async () => {
          const bar = await tickTwo([
            {
              label: 'Cancel invoices',
              variant: 'destructive',
              action: {
                type: 'crud',
                operation: 'update',
                table: 'invoices',
                data: { status: 'Cancelled' },
              },
            },
          ])
          await bar.getByRole('button', { name: 'Cancel invoices' }).click()
          await expect(bar).toContainText('Cancel invoices')
          await expect(bar).toContainText('2 records')
          expect(await statuses(executeQuery)).toEqual(['Sent', 'Sent', 'Overdue'])
          const answer = bar.getByRole('button', { name: 'Cancel invoices', exact: true })
          await expect(answer).toBeVisible()
          await answer.click()
          await expect
            .poll(() => statuses(executeQuery))
            .toEqual(['Cancelled', 'Cancelled', 'Overdue'])
        })

        await test.step("APP-PAGES-DATATABLE-166: an author's own delete keeps the built-in question", async () => {
          const bar = await tickTwo([
            { label: 'Remove', action: { type: 'crud', operation: 'delete', table: 'invoices' } },
          ])
          await bar.getByRole('button', { name: 'Remove', exact: true }).click()
          await expect(bar.getByText('Delete 2 records?')).toBeVisible()
          expect(await statuses(executeQuery)).toHaveLength(3)
          await bar.getByRole('button', { name: 'Cancel', exact: true }).click()
          await expect(bar.getByRole('button', { name: 'Remove', exact: true })).toBeVisible()
          expect(
            (await executeQuery('SELECT id FROM invoices WHERE deleted_at IS NULL')).rows
          ).toHaveLength(3)
        })

        await test.step('APP-PAGES-DATATABLE-167: an empty confirm is refused; the question written, or the key removed, validates', async () => {
          for (const empty of ['', { message: ' ' }]) {
            const refused = await validateDesk(markAsPaidDesk({ confirm: empty }))
            expect(refused.exitCode, refused.stderr).toBe(1)
            expect(refused.stderr).toContain(
              'pages[0].components[0].bulkActions[0].confirm is empty: a confirmation needs a question. Write the question to ask instead, or remove the key.'
            )
            expect(refused.stderr).not.toMatch(/Warning:.*confirm/)
          }
          const asked = await validateDesk(
            markAsPaidDesk({ confirm: 'Mark {count} invoices as paid?' })
          )
          const removed = await validateDesk(markAsPaidDesk({}))
          expect(asked.exitCode, asked.stderr).toBe(0)
          expect(removed.exitCode, removed.stderr).toBe(0)
        })

        await test.step('APP-PAGES-DATATABLE-168: a row and a bulk action draw their icon before the label', async () => {
          const app = billingDeskApp([
            {
              label: 'Send reminder',
              icon: 'mail',
              action: {
                type: 'crud',
                operation: 'update',
                table: 'invoices',
                data: { status: 'Reminded' },
              },
            },
          ])
          const grid = app.pages[0]!.components[0]! as { columns: Record<string, unknown>[] }
          const actions = grid.columns[2] as { actions: Record<string, unknown>[] }
          actions.actions = [
            {
              label: 'Archive',
              icon: 'archive',
              action: {
                type: 'crud',
                operation: 'update',
                table: 'invoices',
                data: { status: 'Archived' },
              },
            },
            {
              label: 'Delete',
              variant: 'destructive',
              action: { type: 'crud', operation: 'delete', table: 'invoices' },
            },
          ]
          await startServerWithSchema(app, { freshDatabase: true })
          await createAuthenticatedAdmin()
          await executeQuery(OPEN_INVOICES)
          await page.goto('/invoices')
          await waitForIslandReady(page, '[data-island="table"]')
          await page.locator('tbody input[type="checkbox"]').first().check()
          const row = page.locator('tbody tr[data-row-id]').first()
          const bar = page.locator('[data-slot="data-table-bulk-actions"]')
          for (const [control, name] of [
            [row.getByRole('button', { name: 'Archive' }), 'Archive'],
            [bar.getByRole('button', { name: 'Send reminder' }), 'Send reminder'],
          ] as const) {
            const icon = control.locator('svg')
            await expect(icon, name).toHaveCount(1)
            await expect(icon).toBeVisible()
            await expect(icon).toHaveAttribute('aria-hidden', 'true')
            await expect(control).toHaveAccessibleName(name)
            await expect(control).toHaveText(name)
          }
          await expect(row.getByRole('button', { name: 'Delete' }).locator('svg')).toHaveCount(0)
        })

        for (const dialect of ['sqlite', 'postgres'] as const) {
          await startServerWithSchema(reviewDeskApp(), {
            databaseEngine: dialect,
            freshDatabase: true,
          })
          await createAuthenticatedAdmin({
            email: `claire-regression-${dialect}@redaction.example`,
          })
          await executeQuery(REVIEW_POSTS)

          await test.step(`APP-PAGES-DATATABLE-125: Publier writes its data onto the post (${dialect})`, async () => {
            const sheet = await openReviewSheet(page, 'Bilan de la saison des vendanges')
            await sheet.getByRole('button', { name: 'Publier', exact: true }).click()
            await page
              .getByRole('alertdialog', { name: PUBLISH_TITLE })
              .getByRole('button', { name: 'Publier', exact: true })
              .click()
            await expect(
              page.getByRole('row', { name: /Bilan de la saison des vendanges/ })
            ).toContainText('Publié')
          })

          await test.step(`APP-PAGES-DATATABLE-124: Supprimer deletes the post, closes the sheet and empties its row (${dialect})`, async () => {
            const sheet = await openReviewSheet(page, 'Ouverture du nouvel atelier à Lyon')
            await sheet.getByRole('button', { name: 'Supprimer', exact: true }).click()
            await page
              .getByRole('alertdialog', { name: EDITORIAL_PROMPT })
              .getByRole('button', { name: 'Supprimer', exact: true })
              .click()
            await expect(sheet).toBeHidden()
            await expect(
              page.getByRole('row', { name: /Ouverture du nouvel atelier/ })
            ).toHaveCount(0)
            await expect
              .poll(async () => livePostTitles(executeQuery))
              .toEqual(['Bilan de la saison des vendanges', 'Portrait de nos maîtres de chai'])
          })
        }
      }
    )
  })
})

test.describe('US-PAGES-DATA-COMPONENTS-DATA-TABLE-ACTION-CONFIRM: Bulk action weight', () => {
  test(
    'APP-PAGES-DATATABLE-162: a bulk action with a variant is drawn as a row action of that variant and carries it as data-variant, while one without keeps the outline button',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: an invoice grid whose bar offers Mark as paid (no variant), Send
      // reminder (secondary) and Delete (destructive), beside row actions Remind
      // (secondary) and Delete (destructive)
      await startServerWithSchema(
        billingDeskApp([
          {
            label: 'Mark as paid',
            action: {
              type: 'crud',
              operation: 'update',
              table: 'invoices',
              data: { status: 'Paid' },
            },
          },
          {
            label: 'Send reminder',
            variant: 'secondary',
            action: {
              type: 'crud',
              operation: 'update',
              table: 'invoices',
              data: { status: 'Reminded' },
            },
          },
          {
            label: 'Delete selected',
            icon: 'trash',
            variant: 'destructive',
            confirm: 'Delete {count} invoices?',
            action: { type: 'crud', operation: 'delete', table: 'invoices' },
          },
        ])
      )
      await createAuthenticatedAdmin()
      await executeQuery(OPEN_INVOICES)
      await page.goto('/invoices')
      await waitForIslandReady(page, '[data-island="table"]')

      // WHEN: the accountant ticks two invoices
      const checkboxes = page.locator('tbody input[type="checkbox"]')
      await checkboxes.nth(0).check()
      await checkboxes.nth(1).check()
      const bar = page.locator('[data-slot="data-table-bulk-actions"]')
      await expect(bar).toBeVisible()
      const row = page.locator('tbody tr[data-row-id]').first()

      // THEN: the destructive bulk action carries its variant and the paint of
      // the destructive row action
      const bulkDelete = bar.getByRole('button', { name: 'Delete selected' })
      await expect(bulkDelete).toHaveAttribute('data-variant', 'destructive')
      expect(await paintOf(bulkDelete)).toEqual(
        await paintOf(row.getByRole('button', { name: 'Delete' }))
      )

      // AND: the secondary one carries its variant and the paint of the secondary row action
      const bulkRemind = bar.getByRole('button', { name: 'Send reminder' })
      await expect(bulkRemind).toHaveAttribute('data-variant', 'secondary')
      expect(await paintOf(bulkRemind)).toEqual(
        await paintOf(row.getByRole('button', { name: 'Remind' }))
      )

      // AND (the control): the bulk action with no variant keeps the bar's
      // outline button, painted otherwise than the destructive one
      const markPaid = bar.getByRole('button', { name: 'Mark as paid' })
      await expect(markPaid).toHaveAttribute('data-variant', 'outline')
      expect(await paintOf(markPaid)).not.toEqual(await paintOf(bulkDelete))
    }
  )

  test(
    'APP-PAGES-DATATABLE-163: a destructive bulk action that does not delete answers its confirmation in the destructive tone, as the built-in Delete does, and a plain one in the primary tone',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: a bar offering Cancel invoices, an update marked destructive, and
      // Mark as paid, an update with no variant, each asking first
      await startServerWithSchema(
        billingDeskApp([
          {
            label: 'Mark as paid',
            confirm: 'Mark {count} invoices as paid?',
            action: {
              type: 'crud',
              operation: 'update',
              table: 'invoices',
              data: { status: 'Paid' },
            },
          },
          {
            label: 'Cancel invoices',
            variant: 'destructive',
            confirm: {
              message: 'Cancel {count} invoices?',
              confirmLabel: 'Cancel them',
              cancelLabel: 'Keep',
            },
            action: {
              type: 'crud',
              operation: 'update',
              table: 'invoices',
              data: { status: 'Cancelled' },
            },
          },
        ])
      )
      await createAuthenticatedAdmin()
      await executeQuery(OPEN_INVOICES)
      await page.goto('/invoices')
      await waitForIslandReady(page, '[data-island="table"]')
      const checkboxes = page.locator('tbody input[type="checkbox"]')
      await checkboxes.nth(0).check()
      await checkboxes.nth(1).check()
      const bar = page.locator('[data-slot="data-table-bulk-actions"]')

      // WHEN: the accountant asks the bar's own Delete, the engine's destructive question
      await bar.getByRole('button', { name: 'Delete', exact: true }).click()
      await expect(bar.getByText('Delete 2 records?')).toBeVisible()
      const deleteAnswer = await paintOf(bar.getByRole('button', { name: 'Delete', exact: true }))
      await bar.getByRole('button', { name: 'Cancel', exact: true }).click()

      // AND: then asks to mark them paid (the control)
      await bar.getByRole('button', { name: 'Mark as paid' }).click()
      await expect(bar.getByText('Mark 2 invoices as paid?')).toBeVisible()

      // THEN: that answer is not drawn in the destructive tone
      expect(
        (await paintOf(bar.getByRole('button', { name: 'Confirm', exact: true }))).background
      ).not.toEqual(deleteAnswer.background)
      await bar.getByRole('button', { name: 'Cancel', exact: true }).click()

      // WHEN: she asks to cancel them
      await bar.getByRole('button', { name: 'Cancel invoices' }).click()
      await expect(bar.getByText('Cancel 2 invoices?')).toBeVisible()

      // THEN: the answer is drawn in the tone of the built-in Delete's answer
      expect(
        (await paintOf(bar.getByRole('button', { name: 'Cancel them', exact: true }))).background
      ).toEqual(deleteAnswer.background)
    }
  )

  test(
    'APP-PAGES-DATATABLE-164: a bulk action variant a row action does not take is refused when the config is read, naming the key',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a bulk action drawn with the bar's own `outline`, a word a row action does not take
      const config = billingDeskApp([
        {
          label: 'Export to accounting',
          variant: 'outline',
          action: {
            type: 'crud',
            operation: 'update',
            table: 'invoices',
            data: { status: 'Exported' },
          },
        },
      ])

      // WHEN: the server reads the config
      // THEN: it is refused, and the refusal names variant
      await expect(startServerWithSchema(config)).rejects.toThrow(/variant/)
    }
  )

  // ── Who asks, and when (DEC-1841) ─────────────────────────────────────────
  //
  // A bulk action that deletes, or that its author marks destructive, always asks before it runs:
  // its own `confirm` when it has one, else a question in the page language. An author's own
  // delete, which replaces the built-in Delete, keeps the built-in question. An empty `confirm` is
  // refused when the config is read.

  test(
    'APP-PAGES-DATATABLE-165: a destructive bulk action with no confirm asks before it runs, naming itself and the count, and is answered by its own label',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: a bar offering Cancel invoices, an update marked destructive that declares no confirm
      await startServerWithSchema(
        billingDeskApp([
          {
            label: 'Cancel invoices',
            variant: 'destructive',
            action: {
              type: 'crud',
              operation: 'update',
              table: 'invoices',
              data: { status: 'Cancelled' },
            },
          },
        ])
      )
      await createAuthenticatedAdmin()
      await executeQuery(OPEN_INVOICES)
      await page.goto('/invoices')
      await waitForIslandReady(page, '[data-island="table"]')
      const checkboxes = page.locator('tbody input[type="checkbox"]')
      await checkboxes.nth(0).check()
      await checkboxes.nth(1).check()
      const bar = page.locator('[data-slot="data-table-bulk-actions"]')

      // WHEN: the accountant presses Cancel invoices
      await bar.getByRole('button', { name: 'Cancel invoices' }).click()

      // THEN: a question naming the action and the two selected rows asks first, and nothing is written
      await expect(bar).toContainText('Cancel invoices')
      await expect(bar).toContainText('2 records')
      expect(await statuses(executeQuery)).toEqual(['Sent', 'Sent', 'Overdue'])

      // AND: its answer carries the action's own label
      const answer = bar.getByRole('button', { name: 'Cancel invoices', exact: true })
      await expect(answer).toBeVisible()

      // WHEN: she answers it
      await answer.click()

      // THEN: the two invoices are cancelled, and the third is left
      await expect.poll(() => statuses(executeQuery)).toEqual(['Cancelled', 'Cancelled', 'Overdue'])
    }
  )

  test(
    "APP-PAGES-DATATABLE-166: an author's own bulk delete with no confirm keeps the built-in Delete's question before it deletes",
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: a bar whose author declares her own Remove, a delete with no confirm, which replaces the built-in Delete
      await startServerWithSchema(
        billingDeskApp([
          { label: 'Remove', action: { type: 'crud', operation: 'delete', table: 'invoices' } },
        ])
      )
      await createAuthenticatedAdmin()
      await executeQuery(OPEN_INVOICES)
      await page.goto('/invoices')
      await waitForIslandReady(page, '[data-island="table"]')
      const checkboxes = page.locator('tbody input[type="checkbox"]')
      await checkboxes.nth(0).check()
      await checkboxes.nth(1).check()
      const bar = page.locator('[data-slot="data-table-bulk-actions"]')

      // WHEN: the accountant presses Remove
      await bar.getByRole('button', { name: 'Remove', exact: true }).click()

      // THEN: the built-in question asks first, and nothing is deleted yet
      await expect(bar.getByText('Delete 2 records?')).toBeVisible()
      expect(await statuses(executeQuery)).toHaveLength(3)

      // WHEN: she cancels
      await bar.getByRole('button', { name: 'Cancel', exact: true }).click()

      // THEN: the three invoices are still there
      await expect(bar.getByRole('button', { name: 'Remove', exact: true })).toBeVisible()
      expect(
        (await executeQuery('SELECT id FROM invoices WHERE deleted_at IS NULL')).rows
      ).toHaveLength(3)
    }
  )

  test(
    'APP-PAGES-DATATABLE-167: a bulk action whose confirm is empty is refused when the config is read, naming the action, to write the question or to remove the key; the question written, or the key removed, validates',
    { tag: ['@spec', '@domain:pages'] },
    async () => {
      // GIVEN: a billing desk whose bar offers Mark as paid, `confirm` as its author wrote it
      for (const empty of ['', { message: ' ' }]) {
        // WHEN: the question is empty, written alone or as a message of spaces
        const refused = await validateDesk(markAsPaidDesk({ confirm: empty }))

        // THEN: the config is refused, naming the action and the two ways out
        expect(refused.exitCode, refused.stderr).toBe(1)
        expect(refused.stderr).toContain(
          'pages[0].components[0].bulkActions[0].confirm is empty: a confirmation needs a question. Write the question to ask instead, or remove the key.'
        )
        expect(refused.stderr).not.toMatch(/Warning:.*confirm/)
      }

      // WHEN (control): the author writes the question, or removes the key
      const asked = await validateDesk(
        markAsPaidDesk({ confirm: 'Mark {count} invoices as paid?' })
      )
      const removed = await validateDesk(markAsPaidDesk({}))

      // THEN: both validate
      expect(asked.exitCode, asked.stderr).toBe(0)
      expect(removed.exitCode, removed.stderr).toBe(0)
    }
  )

  // `icon` on a row action and on a bulk action is drawn before the label, as a button's `icon` is.
  test(
    'APP-PAGES-DATATABLE-168: a row action and a bulk action with an icon draw it before their label, hidden from assistive technology, and keep their label as their name',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: an invoice grid whose bar offers Send reminder with the `mail` icon,
      // beside a row action Archive with the `archive` icon and a row Delete with none
      const app = billingDeskApp([
        {
          label: 'Send reminder',
          icon: 'mail',
          action: {
            type: 'crud',
            operation: 'update',
            table: 'invoices',
            data: { status: 'Reminded' },
          },
        },
      ])
      const grid = app.pages[0]!.components[0]! as { columns: Record<string, unknown>[] }
      const actions = grid.columns[2] as { actions: Record<string, unknown>[] }
      actions.actions = [
        {
          label: 'Archive',
          icon: 'archive',
          action: {
            type: 'crud',
            operation: 'update',
            table: 'invoices',
            data: { status: 'Archived' },
          },
        },
        {
          label: 'Delete',
          variant: 'destructive',
          action: { type: 'crud', operation: 'delete', table: 'invoices' },
        },
      ]
      await startServerWithSchema(app)
      await createAuthenticatedAdmin()
      await executeQuery(OPEN_INVOICES)

      // WHEN: the accountant opens the grid and ticks an invoice
      await page.goto('/invoices')
      await waitForIslandReady(page, '[data-island="table"]')
      await page.locator('tbody input[type="checkbox"]').first().check()
      const row = page.locator('tbody tr[data-row-id]').first()
      const bar = page.locator('[data-slot="data-table-bulk-actions"]')

      // THEN: the row's Archive and the bar's Send reminder each draw one icon,
      // hidden from assistive technology, before their label, which stays their name
      for (const [control, name] of [
        [row.getByRole('button', { name: 'Archive' }), 'Archive'],
        [bar.getByRole('button', { name: 'Send reminder' }), 'Send reminder'],
      ] as const) {
        const icon = control.locator('svg')
        await expect(icon, name).toHaveCount(1)
        await expect(icon).toBeVisible()
        await expect(icon).toHaveAttribute('aria-hidden', 'true')
        await expect(control).toHaveAccessibleName(name)
        await expect(control).toHaveText(name)
      }

      // AND (the control): the row's Delete, which names no icon, draws none
      await expect(row.getByRole('button', { name: 'Delete' }).locator('svg')).toHaveCount(0)
    }
  )
})
