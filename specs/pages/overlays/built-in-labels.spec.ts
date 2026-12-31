/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { waitForIslandReady } from '@/specs/fixtures/island'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for the labels an overlay draws on its own, on a French page.
 *
 * User Story: US-PAGES-OVERLAYS-BUILT-IN-LABELS
 * Source story: docs/user-stories/as-developer/pages/overlays/built-in-labels.md
 * Source: src/domain/models/app/pages/components/component-types/overlays/record-drawer.ts,
 *   src/domain/models/app/pages/components/component-types/overlays/alert-dialog.ts
 *
 * An editorial desk works in French: a grid of articles opens each one in a
 * record sheet that steps through the list, asks before it deletes or
 * publishes, and refuses to save an article without a title; a second page
 * holds a dialog and two alert dialogs. Every word below is one nobody wrote in
 * the config — the page language has to supply it, as it already supplies the
 * Close of every overlay. Each assertion names the French word exactly, so a
 * page still drawing the English default fails on that word.
 */

const DELETE_PROMPT = 'Supprimer cet article ? Cette action est définitive.'
const PUBLISH_TITLE = 'Publier cet article ?'

const editorialDeskApp = {
  name: 'redaction',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      name: 'posts',
      fields: [
        { name: 'title', type: 'single-line-text', required: true },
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
      meta: { lang: 'fr-FR', title: 'Revue des articles', description: 'Les articles à relire' },
      components: [
        {
          type: 'table',
          dataSource: { table: 'posts', sort: [{ field: 'title', direction: 'asc' }] },
          columns: [
            { field: 'title', label: 'Titre' },
            { field: 'author', label: 'Auteur' },
          ],
          onRowClick: { action: 'openSheet', component: 'fiche-article' },
        },
        {
          type: 'sheet',
          id: 'fiche-article',
          role: 'region',
          props: { title: "Fiche de l'article" },
          dataSource: { table: 'posts' },
          recordFields: [
            { name: 'title', type: 'single-line-text', label: 'Titre' },
            { name: 'author', type: 'single-line-text', label: 'Auteur' },
          ],
          navigation: { siblings: true, fullPage: '/articles/$record.id' },
          actions: [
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
                confirmMessage: DELETE_PROMPT,
              },
            },
          ],
        },
      ],
    },
    {
      name: 'article',
      path: '/articles/:id',
      access: ['admin'],
      meta: { lang: 'fr-FR', title: 'Article', description: 'Un article' },
      components: [{ type: 'text', element: 'h1', content: "Page de l'article" }],
    },
    {
      name: 'lettre',
      path: '/lettre',
      access: ['admin'],
      meta: {
        lang: 'fr-FR',
        title: "Lettre d'information",
        description: "La lettre d'information du blog",
      },
      components: [
        {
          type: 'button',
          props: {
            id: 'ouvrir-archivage',
            label: 'Archiver le numéro',
            interactions: { click: { modal: 'archiver-numero' } },
          },
        },
        {
          type: 'dialog',
          props: {
            id: 'archiver-numero',
            title: 'Archiver le numéro de septembre ?',
            description: 'Il ne sera plus proposé aux nouveaux abonnés.',
            confirmLabel: 'Archiver',
          },
        },
        {
          type: 'button',
          props: {
            id: 'ouvrir-envoi',
            label: 'Envoyer la lettre',
            interactions: { click: { modal: 'confirmer-envoi' } },
          },
        },
        {
          type: 'alert-dialog',
          props: { id: 'confirmer-envoi', title: "Envoyer la lettre d'information ?" },
          content: 'Elle part tout de suite à tous les abonnés.',
        },
        {
          type: 'button',
          props: {
            id: 'ouvrir-relecture',
            label: 'Envoyer sans relire',
            interactions: { click: { modal: 'confirmer-sans-relecture' } },
          },
        },
        {
          type: 'alert-dialog',
          props: { id: 'confirmer-sans-relecture', title: 'Envoyer sans relecture ?' },
          content: 'Personne ne relira la lettre avant son envoi.',
          cancelLabel: 'Garder le brouillon',
        },
      ],
    },
  ],
} as const

const EDITORIAL_POSTS = [
  "INSERT INTO posts (id, title, author, status) VALUES (41, 'Bilan de la saison des vendanges', 'Claire Martin', 'Brouillon')",
  "INSERT INTO posts (id, title, author, status) VALUES (42, 'Ouverture du nouvel atelier à Lyon', 'Hugo Bernard', 'Brouillon')",
  "INSERT INTO posts (id, title, author, status) VALUES (43, 'Portrait de nos maîtres de chai', 'Claire Martin', 'Brouillon')",
]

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

/** Opens the review grid and the sheet of the article titled `title`, by its row. */
const openArticleSheet = async (page: Page, title: string) => {
  await page.goto('/revue')
  await waitForIslandReady(page, '[data-island="table"]')
  await page.getByRole('row', { name: new RegExp(title) }).click()
  const sheet = page.getByRole('region', { name: "Fiche de l'article" })
  await expect(sheet.getByRole('button', { name: 'Supprimer', exact: true })).toBeEnabled()
  return sheet
}

test.describe('US-PAGES-OVERLAYS-BUILT-IN-LABELS: Built-in overlay labels', () => {
  test(
    'APP-PAGES-OVERLAY-LABELS-001: on a French page, the question a record sheet footer action asks names its cancel button Annuler, whether the crud action itself or a confirm object asks it, and pressing it sends nothing',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: an editor with the harvest review's sheet open on the French review desk
      await startServerWithSchema(editorialDeskApp)
      await createAuthenticatedAdmin()
      await executeQuery(EDITORIAL_POSTS)
      const writes = recordWrites(page)
      const sheet = await openArticleSheet(page, 'Bilan de la saison des vendanges')

      // WHEN: she presses Supprimer, whose question is declared inside its crud action
      await sheet.getByRole('button', { name: 'Supprimer', exact: true }).click()

      // THEN: the question offers Annuler, and no English Cancel
      const deleteQuestion = page.getByRole('alertdialog', { name: DELETE_PROMPT })
      await expect(
        deleteQuestion.getByRole('button', { name: 'Annuler', exact: true })
      ).toBeVisible()
      await expect(deleteQuestion.getByRole('button', { name: 'Cancel' })).toHaveCount(0)

      // WHEN: she answers Annuler
      await deleteQuestion.getByRole('button', { name: 'Annuler', exact: true }).click()

      // THEN: the question closes, the sheet stays on the article, and nothing was sent
      await expect(deleteQuestion).toBeHidden()
      await expect(sheet).toBeVisible()
      expect(writes).toEqual([])

      // WHEN: she presses Publier, whose question is a confirm object naming no cancel label
      await sheet.getByRole('button', { name: 'Publier', exact: true }).click()

      // THEN: that question offers Annuler too, and answering it sends nothing
      const publishQuestion = page.getByRole('alertdialog', { name: PUBLISH_TITLE })
      await expect(publishQuestion.getByRole('button', { name: 'Cancel' })).toHaveCount(0)
      await publishQuestion.getByRole('button', { name: 'Annuler', exact: true }).click()
      await expect(publishQuestion).toBeHidden()
      expect(writes).toEqual([])
      const stored = await executeQuery('SELECT status, deleted_at FROM posts WHERE id = 41')
      expect(stored.rows[0]).toEqual({ status: 'Brouillon', deleted_at: null })
    }
  )

  test(
    'APP-PAGES-OVERLAY-LABELS-002: on a French page, a record sheet navigation reads Précédent, Suivant and Ouvrir la page complète, and is announced as Navigation entre les enregistrements',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the editor opens the Lyon workshop article, the middle row of the grid
      await startServerWithSchema(editorialDeskApp)
      await createAuthenticatedAdmin()
      await executeQuery(EDITORIAL_POSTS)
      const sheet = await openArticleSheet(page, 'Ouverture du nouvel atelier à Lyon')

      // WHEN: she looks at the sheet's navigation
      const navigation = sheet.getByRole('navigation', {
        name: 'Navigation entre les enregistrements',
      })

      // THEN: it is announced in French, and its three controls read in French
      await expect(navigation).toBeVisible()
      await expect(navigation.getByRole('button', { name: 'Précédent', exact: true })).toBeEnabled()
      await expect(navigation.getByRole('button', { name: 'Suivant', exact: true })).toBeEnabled()
      await expect(
        navigation.getByRole('link', { name: 'Ouvrir la page complète', exact: true })
      ).toBeVisible()

      // AND: Suivant still steps to the next article of the list
      await navigation.getByRole('button', { name: 'Suivant', exact: true }).click()
      await expect(page).toHaveURL(/[?&]record=43(&|$)/)
    }
  )

  test(
    'APP-PAGES-OVERLAY-LABELS-003: on a French page, the banner an editable record sheet shows when it refuses a save is announced as Erreur de validation',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the editor has the harvest review open in its editable sheet
      await startServerWithSchema(editorialDeskApp)
      await createAuthenticatedAdmin()
      await executeQuery(EDITORIAL_POSTS)
      const writes = recordWrites(page)
      const sheet = await openArticleSheet(page, 'Bilan de la saison des vendanges')
      const title = sheet.locator('[name="title"]')
      await expect(title).toHaveValue('Bilan de la saison des vendanges')

      // WHEN: she empties the required title and saves
      await title.fill('')
      await sheet.getByRole('button', { name: 'Enregistrer', exact: true }).click()

      // THEN: the refusal is announced under a French name
      await expect(sheet.getByRole('alert', { name: 'Erreur de validation' })).toBeVisible()

      // AND: nothing was sent
      expect(writes).toEqual([])
    }
  )

  test(
    'APP-PAGES-OVERLAY-LABELS-004: on a French page, a dialog that sets confirmLabel and no cancelLabel names its cancel button Annuler',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, createAuthenticatedAdmin }) => {
      // GIVEN: the newsletter page, whose archive dialog names only its confirm button
      await startServerWithSchema(editorialDeskApp)
      await createAuthenticatedAdmin()
      await page.goto('/lettre')

      // WHEN: the editor opens it
      await page.locator('#ouvrir-archivage').click()

      // THEN: the dialog offers Archiver as written and Annuler beside it
      const dialog = page.getByRole('alertdialog', { name: 'Archiver le numéro de septembre ?' })
      await expect(dialog.getByRole('button', { name: 'Archiver', exact: true })).toBeVisible()
      await expect(dialog.getByRole('button', { name: 'Annuler', exact: true })).toBeVisible()
      await expect(dialog.getByRole('button', { name: 'Cancel' })).toHaveCount(0)

      // AND: Annuler closes it
      await dialog.getByRole('button', { name: 'Annuler', exact: true }).click()
      await expect(dialog).toBeHidden()
    }
  )

  test(
    'APP-PAGES-OVERLAY-LABELS-005: on a French page, an alert dialog that sets neither cancelLabel nor confirmLabel names its buttons Annuler and Continuer, and a label it does set is drawn as written',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, createAuthenticatedAdmin }) => {
      // GIVEN: the newsletter page, whose send confirmation names neither button
      await startServerWithSchema(editorialDeskApp)
      await createAuthenticatedAdmin()
      await page.goto('/lettre')

      // WHEN: the editor asks to send the newsletter
      await page.locator('#ouvrir-envoi').click()

      // THEN: the confirmation offers Annuler and Continuer, in that order
      const send = page.getByRole('alertdialog', { name: "Envoyer la lettre d'information ?" })
      await expect(send.getByRole('button')).toHaveText(['Annuler', 'Continuer'])
      await send.getByRole('button', { name: 'Annuler', exact: true }).click()
      await expect(send).toBeHidden()

      // WHEN: she asks to send it without review, a confirmation that names its cancel button
      await page.locator('#ouvrir-relecture').click()

      // THEN: the authored label is drawn as written, and only the missing one is supplied
      const unreviewed = page.getByRole('alertdialog', { name: 'Envoyer sans relecture ?' })
      await expect(unreviewed.getByRole('button')).toHaveText(['Garder le brouillon', 'Continuer'])
    }
  )

  test(
    'APP-PAGES-OVERLAY-LABELS-REGRESSION: an editor reviewing articles on a French page meets no English word in a record sheet, its confirmations, a dialog or an alert dialog',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery, createAuthenticatedAdmin }) => {
      await startServerWithSchema(editorialDeskApp)
      await createAuthenticatedAdmin()
      await executeQuery(EDITORIAL_POSTS)
      const writes = recordWrites(page)

      await test.step('APP-PAGES-OVERLAY-LABELS-001: the sheet questions cancel with Annuler', async () => {
        const sheet = await openArticleSheet(page, 'Bilan de la saison des vendanges')
        await sheet.getByRole('button', { name: 'Supprimer', exact: true }).click()
        const deleteQuestion = page.getByRole('alertdialog', { name: DELETE_PROMPT })
        await deleteQuestion.getByRole('button', { name: 'Annuler', exact: true }).click()
        await expect(deleteQuestion).toBeHidden()
        await sheet.getByRole('button', { name: 'Publier', exact: true }).click()
        const publishQuestion = page.getByRole('alertdialog', { name: PUBLISH_TITLE })
        await publishQuestion.getByRole('button', { name: 'Annuler', exact: true }).click()
        await expect(publishQuestion).toBeHidden()
        expect(writes).toEqual([])
      })

      await test.step('APP-PAGES-OVERLAY-LABELS-003: the refusal banner is named in French', async () => {
        const sheet = page.getByRole('region', { name: "Fiche de l'article" })
        await sheet.locator('[name="title"]').fill('')
        await sheet.getByRole('button', { name: 'Enregistrer', exact: true }).click()
        await expect(sheet.getByRole('alert', { name: 'Erreur de validation' })).toBeVisible()
        expect(writes).toEqual([])
      })

      await test.step('APP-PAGES-OVERLAY-LABELS-002: the navigation reads in French', async () => {
        const sheet = await openArticleSheet(page, 'Ouverture du nouvel atelier à Lyon')
        const navigation = sheet.getByRole('navigation', {
          name: 'Navigation entre les enregistrements',
        })
        await expect(
          navigation.getByRole('link', { name: 'Ouvrir la page complète', exact: true })
        ).toBeVisible()
        await navigation.getByRole('button', { name: 'Suivant', exact: true }).click()
        await expect(page).toHaveURL(/[?&]record=43(&|$)/)
        await navigation.getByRole('button', { name: 'Précédent', exact: true }).click()
        await expect(page).toHaveURL(/[?&]record=42(&|$)/)
      })

      await test.step('APP-PAGES-OVERLAY-LABELS-004: a dialog naming only its confirm cancels with Annuler', async () => {
        await page.goto('/lettre')
        await page.locator('#ouvrir-archivage').click()
        const dialog = page.getByRole('alertdialog', { name: 'Archiver le numéro de septembre ?' })
        await dialog.getByRole('button', { name: 'Annuler', exact: true }).click()
        await expect(dialog).toBeHidden()
      })

      await test.step('APP-PAGES-OVERLAY-LABELS-005: an alert dialog naming no button reads Annuler and Continuer', async () => {
        await page.locator('#ouvrir-envoi').click()
        const send = page.getByRole('alertdialog', { name: "Envoyer la lettre d'information ?" })
        await expect(send.getByRole('button')).toHaveText(['Annuler', 'Continuer'])
        await send.getByRole('button', { name: 'Annuler', exact: true }).click()
        await page.locator('#ouvrir-relecture').click()
        await expect(
          page.getByRole('alertdialog', { name: 'Envoyer sans relecture ?' }).getByRole('button')
        ).toHaveText(['Garder le brouillon', 'Continuer'])
      })
    }
  )
})
