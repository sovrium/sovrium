/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { waitForIslandReady } from '@/specs/fixtures/island'
import type { Locator, Page } from '@playwright/test'

/**
 * E2E specs for the remaining built-in words, read in the page language: the kanban column of cards
 * with no group value, the Load More of a list and of a gallery, the month names on a chart's date
 * axis, and the messages the built-in sign-in form gives a field left empty or an address mistyped;
 * the sign-in form's refusal of a wrong address or password, the data grid's phone View menu, a
 * description list's checkbox words, and a comments thread's guest form, empty state, section name
 * and `$t:` placeholder; the guest form's refusals, a grid's checkbox cell, a drawer's empty
 * Comments tab, the sign-up refusal, the overlay placeholders, the copy button, the summary colon,
 * a crud select's empty row and one datetime spelling in the field's time zone.
 *
 * Source story: docs/user-stories/as-developer/internationalization/interpreter-ui-strings-remaining-words.md
 *   → US-I18N-INTERPRETER-UI-STRINGS-REMAINING-WORDS
 * Parent story: docs/user-stories/as-developer/internationalization/interpreter-ui-strings.md
 *
 * `interpreter-ui-strings-islands.spec.ts` holds the sibling story.
 *
 * Each French criterion also asserts that the English word is gone, and the
 * English criterion holds an English page to the exact English words, so
 * swapping one hard-coded language for the other fails one half or the other.
 */

test.use({ serverMode: 'inprocess' })

/** A page language. */
type Lang = 'en' | 'fr'

/** The password every account in these specs signs up with. */
const STUDIO_PASSWORD = 'Lumen-Chantiers-2026!'

/**
 * Atelier Lumen's French invoicing page (APP-I18N-UI-STRINGS-116): one button
 * regenerates the month's invoices and waits for the run, which takes twelve
 * seconds, longer than a request is held open. `translations` are the author's
 * French overrides.
 */
const invoiceRunApp = (translations?: Readonly<Record<string, string>>) => ({
  name: 'atelier-lumen-facturation',
  languages: {
    default: 'fr',
    supported: [{ code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' } as const],
    ...(translations === undefined ? {} : { translations: { fr: translations } }),
  },
  automations: [
    {
      name: 'regenerate-invoices',
      trigger: { type: 'manual' as const, label: 'Régénérer les factures' },
      actions: [
        {
          name: 'regenerate',
          type: 'code' as const,
          operator: 'runTypescript' as const,
          props: {
            timeout: 30_000,
            code: 'async function execute() { await new Promise((resolve) => setTimeout(resolve, 12000)); return { invoices: 14 } }',
          },
        },
      ],
    },
  ],
  pages: [
    {
      name: 'facturation',
      path: '/facturation',
      meta: { lang: 'fr-FR', title: 'Facturation', description: 'Facturation du mois' },
      components: [
        {
          type: 'button' as const,
          content: 'Régénérer les factures du mois',
          props: { id: 'regenerate-btn' },
          action: {
            type: 'automation' as const,
            name: 'regenerate-invoices',
            await: true,
            onSuccess: { toast: { message: 'Factures régénérées', variant: 'success' as const } },
          },
        },
      ],
    },
  ],
})

/**
 * Atelier Lumen's workshop board, in `lang`: four jobs, one of them not yet
 * given a stage, each with a start day in early 2026.
 *
 * - `/tableau`: the jobs on a kanban board, one column per stage;
 * - `/liste` and `/galerie`: the jobs as a list and as a gallery, two at a time;
 * - `/liste-continue` and `/galerie-continue`: the same, loading on scroll and
 *   saying how many jobs they hold so far;
 * - `/activite`: a bar chart counting the jobs started each month;
 * - `/connexion`: the built-in sign-in form;
 * - `/registre`: the jobs in a data grid, ten to a page;
 * - `/chantiers/:id`: one job as a description list, its signed-quote
 *   checkbox among the entries;
 * - `/questions`: the questions thread under the first job, open to guests,
 *   its composer's placeholder an author `$t:` key.
 *
 * `translations` are the author's overrides for that language, read beside the
 * app's own `chantier.question` key.
 */
const workshopBoardApp = (lang: Lang, translations?: Readonly<Record<string, string>>) => {
  const fr = lang === 'fr'
  const meta = (title: string) => ({ lang: fr ? 'fr-FR' : 'en-GB', title, description: title })
  const jobTitle = { type: 'text' as const, element: 'h3' as const, content: '$record.titre' }
  return {
    name: `atelier-lumen-board-${lang}`,
    auth: { strategies: [{ type: 'emailAndPassword' as const }] },
    languages: {
      default: lang,
      supported: [
        fr
          ? ({ code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' } as const)
          : ({ code: 'en', locale: 'en-GB', label: 'English', direction: 'ltr' } as const),
      ],
      translations: {
        [lang]: {
          'chantier.question': fr
            ? 'Posez votre question sur ce chantier…'
            : 'Ask a question about this job…',
          ...translations,
        },
      },
    },
    tables: [
      {
        id: 1201,
        name: 'chantiers',
        fields: [
          { id: 1, name: 'titre', type: 'single-line-text' as const, required: true },
          {
            id: 2,
            name: 'etape',
            type: 'single-select' as const,
            options: [{ value: 'a-faire' }, { value: 'en-cours' }],
          },
          { id: 3, name: 'debut', type: 'date' as const },
          { id: 4, name: 'devis_signe', type: 'checkbox' as const, default: false },
        ],
        permissions: { read: 'all' as const, comment: 'all' as const },
        comments: { guestComments: true },
      },
    ],
    pages: [
      {
        name: 'tableau',
        path: '/tableau',
        meta: meta(fr ? 'Tableau des chantiers' : 'Job board'),
        components: [
          {
            type: 'kanban' as const,
            dataSource: { table: 'chantiers' },
            kanbanGroupBy: { field: 'etape' },
            card: { children: [jobTitle] },
          },
        ],
      },
      {
        name: 'liste',
        path: '/liste',
        meta: meta(fr ? 'Liste des chantiers' : 'Job list'),
        components: [
          {
            type: 'list' as const,
            props: { 'data-testid': 'job-list' },
            dataSource: { table: 'chantiers', pagination: { pageSize: 2, style: 'loadMore' } },
            children: [{ type: 'text' as const, content: '$record.titre' }],
          },
        ],
      },
      {
        name: 'galerie',
        path: '/galerie',
        meta: meta(fr ? 'Galerie des chantiers' : 'Job gallery'),
        components: [
          {
            type: 'gallery' as const,
            props: { 'data-testid': 'job-gallery' },
            dataSource: { table: 'chantiers', pagination: { pageSize: 2, style: 'loadMore' } },
            layout: 'grid' as const,
            galleryCard: { children: [jobTitle] },
          },
        ],
      },
      {
        name: 'liste-continue',
        path: '/liste-continue',
        meta: meta(fr ? 'Liste continue' : 'Endless job list'),
        components: [
          {
            type: 'list' as const,
            dataSource: { table: 'chantiers', limit: 2 },
            listDisplay: {
              itemTemplate: { title: '$record.titre' },
              loadMore: 'infinite' as const,
            },
          },
        ],
      },
      {
        name: 'galerie-continue',
        path: '/galerie-continue',
        meta: meta(fr ? 'Galerie continue' : 'Endless job gallery'),
        components: [
          {
            type: 'gallery' as const,
            dataSource: { table: 'chantiers', pagination: { pageSize: 2, style: 'infinite' } },
            layout: 'grid' as const,
            galleryCard: { children: [jobTitle] },
          },
        ],
      },
      {
        name: 'activite',
        path: '/activite',
        meta: meta(fr ? 'Activité' : 'Activity'),
        components: [
          {
            type: 'chart' as const,
            props: {
              'data-testid': 'jobs-by-month',
              'aria-label': fr ? 'Chantiers par mois' : 'Jobs by month',
            },
            chartType: 'bar' as const,
            dataSource: { table: 'chantiers' },
            xAxis: { field: 'debut', format: 'date' as const },
            chartAggregate: { function: 'count' as const, groupBy: 'debut', interval: 'month' },
          },
        ],
      },
      {
        name: 'connexion',
        path: '/connexion',
        meta: meta(fr ? 'Connexion' : 'Sign in'),
        components: [
          {
            type: 'form' as const,
            props: { id: 'sign-in' },
            action: {
              type: 'auth' as const,
              method: 'login' as const,
              strategy: 'email' as const,
              onSuccess: { navigate: '/tableau' },
            },
          },
        ],
      },
      {
        name: 'registre',
        path: '/registre',
        meta: meta(fr ? 'Registre des chantiers' : 'Job register'),
        components: [
          {
            type: 'table' as const,
            dataSource: { table: 'chantiers' },
            pagination: { pageSize: 10 },
            columns: [
              { field: 'titre', label: fr ? 'Chantier' : 'Job' },
              { field: 'etape', label: fr ? 'Étape' : 'Stage' },
            ],
          },
        ],
      },
      {
        name: 'chantier',
        path: '/chantiers/:id',
        meta: meta(fr ? 'Fiche chantier' : 'Job sheet'),
        dataSource: { table: 'chantiers', mode: 'single' as const, param: 'id' },
        components: [
          {
            type: 'description-list' as const,
            items: [
              { term: fr ? 'Chantier' : 'Job', field: 'titre' },
              { term: fr ? 'Devis signé' : 'Quote signed', field: 'devis_signe' },
            ],
          },
        ],
      },
      {
        name: 'questions',
        path: '/questions',
        meta: meta(fr ? 'Questions sur le chantier' : 'Questions about the job'),
        components: [
          {
            type: 'comments' as const,
            table: 'chantiers',
            recordId: '1',
            props: { placeholder: '$t:chantier.question' },
          },
        ],
      },
    ],
  } as const
}

/**
 * Four jobs: two to do, one under way, and the wedding box, not yet given a
 * stage. Only the bespoke binding's quote is signed.
 */
const JOBS_SEED = [
  "INSERT INTO chantiers (id, titre, etape, debut, devis_signe) VALUES (1, 'Reliure sur mesure', 'a-faire', '2026-01-12', TRUE)",
  "INSERT INTO chantiers (id, titre, etape, debut, devis_signe) VALUES (2, 'Dorure à chaud', 'en-cours', '2026-02-03', FALSE)",
  "INSERT INTO chantiers (id, titre, etape, debut, devis_signe) VALUES (3, 'Coffret de mariage', NULL, '2026-03-20', FALSE)",
  "INSERT INTO chantiers (id, titre, etape, debut, devis_signe) VALUES (4, 'Restauration du missel', 'a-faire', '2026-03-25', FALSE)",
] as const

/** File the four jobs straight into the database. */
const seedJobs = async (executeQuery: (statement: string) => Promise<unknown>): Promise<void> => {
  for (const statement of JOBS_SEED) await executeQuery(statement)
}

/** The board column holding the wedding box — the job with no stage. */
const unstagedColumn = (page: Page): Locator =>
  page.locator('[data-column]').filter({ hasText: 'Coffret de mariage' })

/**
 * The button a list or a gallery draws under its rows to load the rest — the
 * only button on those pages.
 */
const loadMoreButton = (page: Page): Locator => page.getByRole('main').getByRole('button')

/**
 * A list drawn from its own rows offers the rest as a link the server draws
 * to its next window (the only link its rows leave in the page's main region),
 * carrying the same words as a gallery's button.
 */
const loadMoreLink = (page: Page): Locator => page.getByRole('main').getByRole('link')

/** The polite count an endless list or gallery keeps of the jobs it holds so far. */
const loadedCount = (page: Page): Locator => page.locator('[data-infinite-status]')

/** The text of every label along the chart's axes. */
const axisLabels = async (page: Page): Promise<string> => {
  const chart = page.getByTestId('jobs-by-month')
  await expect(chart.locator('svg').first()).toBeVisible()
  return (await chart.locator('svg').first().textContent()) ?? ''
}

/** Open the sign-in page and submit the form empty, returning the form. */
const signInMistakes = async (page: Page): Promise<Locator> => {
  await page.goto('/connexion')
  await waitForIslandReady(page, '[data-island="auth-form"]')
  const form = page.locator('#sign-in')
  await form.locator('button[type="submit"]').click()
  await expect(form.getByTestId('error-summary')).toBeVisible()
  return form
}

/**
 * Open the sign-in page and submit an address no account holds with a
 * password, returning the form once it has drawn the refusal.
 */
const signInRefused = async (page: Page): Promise<Locator> => {
  await page.goto('/connexion')
  await waitForIslandReady(page, '[data-island="auth-form"]')
  const form = page.locator('#sign-in')
  await form.locator('input[type="email"]').fill('personne@atelier-lumen.example')
  await form.locator('input[type="password"]').fill(STUDIO_PASSWORD)
  await form.locator('button[type="submit"]').click()
  await expect(form.getByRole('alert')).toBeVisible()
  return form
}

/** The data grid's bottom bar: its range, its pager and, on a phone, its View menu. */
const gridBottomBar = (page: Page): Locator =>
  page.locator('nav[data-slot="data-table-pagination"]')

/** Open the job register on a 390 px phone, returning the grid's bottom bar. */
const phoneRegister = async (page: Page): Promise<Locator> => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/registre')
  await expect(page.getByRole('table')).toContainText('Reliure sur mesure')
  const bar = gridBottomBar(page)
  await bar.scrollIntoViewIfNeeded()
  return bar
}

/** The detail drawn beside a description-list term. */
const descriptionOf = (page: Page, term: string): Locator =>
  page.locator('dt', { hasText: term }).locator('xpath=following-sibling::dd[1]')

/** The questions thread, as a guest reads it. */
const questionsThread = (page: Page): Locator => page.locator('[data-component="comments"]')

/** The guest form under the questions thread. */
const guestForm = (page: Page): Locator => page.locator('form[data-comments-form="guest"]')

/** The password the quote book's accounts sign up with. */
const QUOTE_PASSWORD = 'Lumen-Devis-2026!'

/**
 * Atelier Lumen's quote book, in `lang`:
 *
 * - `/devis-registre`: the quotes in a data grid, with their signed checkbox
 *   and a summary totalling their amounts;
 * - `/devis`: the generic record drawer over the quotes, its Comments tab
 *   open to a signed-in reader;
 * - `/devis/:id/statut`: a crud form updating one quote's status through a
 *   select;
 * - `/aide`: a code block with the default copy button, one renamed inside
 *   its `props`, and a dialog;
 * - `/inscription`: the built-in sign-up form.
 *
 * `translations` are the author's overrides for that language.
 */
const quoteBookApp = (lang: Lang, translations?: Readonly<Record<string, string>>) => {
  const fr = lang === 'fr'
  const meta = (title: string) => ({ lang: fr ? 'fr-FR' : 'en-GB', title, description: title })
  return {
    name: `atelier-lumen-devis-${lang}`,
    auth: { strategies: [{ type: 'emailAndPassword' as const }] },
    languages: {
      default: lang,
      supported: [
        fr
          ? ({ code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' } as const)
          : ({ code: 'en', locale: 'en-GB', label: 'English', direction: 'ltr' } as const),
      ],
      ...(translations === undefined ? {} : { translations: { [lang]: translations } }),
    },
    tables: [
      {
        id: 1301,
        name: 'devis',
        fields: [
          { id: 1, name: 'titre', type: 'single-line-text' as const, required: true },
          { id: 2, name: 'signe', type: 'checkbox' as const, default: false },
          { id: 3, name: 'montant', type: 'currency' as const, currency: 'EUR' },
          {
            id: 4,
            name: 'statut',
            type: 'single-select' as const,
            options: [
              { value: 'envoye', label: fr ? 'Envoyé' : 'Sent' },
              { value: 'accepte', label: fr ? 'Accepté' : 'Accepted' },
            ],
          },
        ],
        comments: {},
        permissions: {
          read: 'all' as const,
          create: 'all' as const,
          update: 'all' as const,
          comment: 'authenticated' as const,
        },
      },
    ],
    pages: [
      {
        name: 'devis-registre',
        path: '/devis-registre',
        meta: meta(fr ? 'Registre des devis' : 'Quote register'),
        components: [
          {
            type: 'table' as const,
            dataSource: { table: 'devis' },
            columns: [
              { field: 'titre', label: fr ? 'Devis' : 'Quote' },
              { field: 'signe', label: fr ? 'Signé' : 'Signed' },
              { field: 'montant', label: fr ? 'Montant' : 'Amount' },
            ],
            summary: [{ field: 'montant', function: 'sum' as const, label: 'Total' }],
          },
        ],
      },
      {
        name: 'devis',
        path: '/devis',
        meta: meta(fr ? 'Devis' : 'Quotes'),
        components: [
          { type: 'sheet' as const, id: 'devis-drawer', dataSource: { table: 'devis' } },
        ],
      },
      {
        name: 'devis-statut',
        path: '/devis/:id/statut',
        meta: meta(fr ? 'Statut du devis' : 'Quote status'),
        components: [
          {
            type: 'form' as const,
            props: { id: 'statut' },
            dataSource: { table: 'devis', mode: 'single' as const, param: 'id' },
            action: {
              type: 'crud' as const,
              operation: 'update' as const,
              table: 'devis',
              submitLabel: fr ? 'Enregistrer' : 'Save',
            },
            fields: [{ field: 'statut', label: fr ? 'Statut' : 'Status' }],
          },
        ],
      },
      {
        name: 'aide',
        path: '/aide',
        meta: meta(fr ? 'Aide' : 'Help'),
        components: [
          {
            type: 'code' as const,
            props: { language: 'bash', 'data-testid': 'install' },
            content: 'bun install',
          },
          {
            type: 'code' as const,
            props: {
              language: 'bash',
              'data-testid': 'start',
              copyLabel: fr ? 'Copier la commande' : 'Copy the command',
            },
            content: 'bun run start',
          },
          {
            type: 'dialog' as const,
            props: { id: 'aide-dialogue', title: fr ? 'Besoin d’aide' : 'Need help' },
            children: [{ type: 'text' as const, content: fr ? 'Écrivez-nous.' : 'Write to us.' }],
          },
        ],
      },
      {
        name: 'inscription',
        path: '/inscription',
        meta: meta(fr ? 'Inscription' : 'Sign up'),
        components: [
          {
            type: 'form' as const,
            props: { id: 'sign-up' },
            action: {
              type: 'auth' as const,
              method: 'signup' as const,
              strategy: 'email' as const,
            },
          },
        ],
      },
    ],
  } as const
}

/** Two quotes: the binding one signed, the gilding one not. */
const QUOTES_SEED = [
  "INSERT INTO devis (id, titre, signe, montant, statut) VALUES (1, 'Reliure sur mesure', TRUE, 850, 'envoye')",
  "INSERT INTO devis (id, titre, signe, montant, statut) VALUES (2, 'Dorure à chaud', FALSE, 350, 'envoye')",
] as const

/** File the two quotes straight into the database. */
const seedQuotes = async (executeQuery: (statement: string) => Promise<unknown>): Promise<void> => {
  for (const statement of QUOTES_SEED) await executeQuery(statement)
}

/** The grid cell drawing a quote's signed checkbox. */
const signedCell = (page: Page, quote: string): Locator =>
  page.getByRole('row').filter({ hasText: quote }).locator('[data-field="signe"]')

/** The served HTML of a page, before any island mounts. */
const servedHtml = async (page: Page, path: string): Promise<string> => {
  const response = await page.request.get(path)
  expect(response.status()).toBe(200)
  return response.text()
}

/** The placeholder paragraph an island host serves before it mounts. */
const islandPlaceholder = (html: string, island: string): string | undefined =>
  new RegExp(`data-island="${island}"[^>]*>\\s*<div[^>]*>\\s*<p>([^<]*)</p>`).exec(html)?.[1]

/** Submit the sign-up form with an address that already holds an account. */
const signUpTwice = async (page: Page, email: string): Promise<Locator> => {
  await page.goto('/inscription')
  await waitForIslandReady(page, '[data-island="auth-form"]')
  const form = page.locator('#sign-up')
  await form.locator('input[type="email"]').fill(email)
  await form.locator('input[type="password"]').fill(QUOTE_PASSWORD)
  await form.locator('button[type="submit"]').click()
  await expect(form.getByRole('alert')).toBeVisible()
  return form
}

/** Open the crud form's status select, returning the options it offers. */
const statusOptions = async (page: Page): Promise<Locator> => {
  await page.goto('/devis/1/statut')
  await page.locator('#statut').getByRole('combobox').click()
  return page.getByRole('option')
}

/**
 * The workshop agenda, in French: one workshop at 17:00 UTC (18:00 in
 * Paris), drawn by a grid, a list of record fields and a description list,
 * its datetime field in `timeZone`.
 */
/**
 * The workshop agenda: one start drawn by a grid, a list's record field and a
 * description list. `display` picks the format all three name (`datetime` unless
 * told otherwise) and the field's own `timeFormat`.
 */
const agendaApp = (
  timeZone: string,
  display: Readonly<{ format?: 'datetime' | 'time'; timeFormat?: '12-hour' | '24-hour' }> = {}
) =>
  ({
    name: 'atelier-lumen-agenda',
    languages: {
      default: 'fr',
      supported: [{ code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' }],
    },
    tables: [
      {
        id: 1302,
        name: 'ateliers',
        permissions: { read: 'all' as const },
        fields: [
          { id: 1, name: 'titre', type: 'single-line-text' as const },
          {
            id: 2,
            name: 'debut',
            type: 'datetime' as const,
            timeZone,
            ...(display.timeFormat === undefined ? {} : { timeFormat: display.timeFormat }),
          },
        ],
      },
    ],
    pages: [
      {
        name: 'agenda',
        path: '/agenda',
        meta: { lang: 'fr-FR', title: 'Agenda', description: 'Agenda' },
        components: [
          {
            type: 'table' as const,
            props: { 'aria-label': 'Ateliers' },
            dataSource: { table: 'ateliers' },
            columns: [
              { field: 'titre', label: 'Titre' },
              { field: 'debut', label: 'Début', format: display.format ?? 'datetime' },
            ],
          },
          {
            type: 'list' as const,
            props: { 'data-testid': 'agenda-liste' },
            dataSource: { table: 'ateliers' },
            children: [
              {
                type: 'record-field' as const,
                format: display.format ?? 'datetime',
                props: { field: 'debut' },
              },
            ],
          },
        ],
      },
      {
        name: 'atelier',
        path: '/ateliers/:id',
        meta: { lang: 'fr-FR', title: 'Atelier', description: 'Atelier' },
        dataSource: { table: 'ateliers', mode: 'single' as const, param: 'id' },
        components: [
          {
            type: 'description-list' as const,
            items: [
              { term: 'Début', detail: '$record.debut', format: display.format ?? 'datetime' },
            ],
          },
        ],
      },
    ],
  }) as const

/** One workshop, at 17:00 UTC on 31 October 2026 — 18:00 in Paris. */
const seedWorkshop = async (
  executeQuery: (statement: string) => Promise<unknown>
): Promise<void> => {
  await executeQuery(
    "INSERT INTO ateliers (id, titre, debut) VALUES (1, 'Atelier de reliure', '2026-10-31T17:00:00Z')"
  )
}

/** How the grid, a list's record field and a description list each draw the workshop's start. */
const startReadings = async (
  page: Page,
  drawn: string | RegExp = '2026'
): Promise<readonly [string, string, string]> => {
  await page.goto('/agenda')
  const gridCell = page
    .getByRole('row')
    .filter({ hasText: 'Atelier de reliure' })
    .locator('[data-field="debut"]')
  await expect(gridCell).toContainText(drawn)
  const listField = page.getByTestId('agenda-liste')
  await expect(listField).toContainText(drawn)
  const grid = ((await gridCell.textContent()) ?? '').trim()
  const list = ((await listField.textContent()) ?? '').trim()
  await page.goto('/ateliers/1')
  const detail = descriptionOf(page, 'Début')
  await expect(detail).toContainText(drawn)
  return [grid, list, ((await detail.textContent()) ?? '').trim()]
}

/** A time of day as any clock writes it: what a time-only reading is ready on. */
const CLOCK_TIME = /\d{1,2}:\d{2}/

/**
 * The publishing desk of Éditions Lumen (APP-I18N-UI-STRINGS-118 to -127): its
 * publications with their release date, print run in thousands, proofreader,
 * collections and cover files, on the pages a reader meets them. One config
 * serves the ten criteria, in either language; `translations` are the author's
 * own overrides.
 */
const publishingDeskApp = (lang: Lang, translations?: Readonly<Record<string, string>>) => {
  const fr = lang === 'fr'
  const meta = (title: string) => ({ lang: fr ? 'fr-FR' : 'en-GB', title, description: title })
  const everyone = {
    read: 'authenticated',
    create: 'authenticated',
    update: 'authenticated',
  } as const
  return {
    name: `editions-lumen-${lang}`,
    auth: { strategies: [{ type: 'emailAndPassword' as const }] },
    buckets: [{ name: 'couvertures' }],
    languages: {
      default: lang,
      supported: [
        fr
          ? ({ code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' } as const)
          : ({ code: 'en', locale: 'en-GB', label: 'English', direction: 'ltr' } as const),
      ],
      ...(translations === undefined ? {} : { translations: { [lang]: translations } }),
    },
    tables: [
      {
        id: 1301,
        name: 'publications',
        label: 'Publication',
        labelPlural: 'Publications',
        fields: [
          {
            id: 1,
            name: 'titre',
            type: 'single-line-text' as const,
            label: fr ? 'Titre' : 'Title',
          },
          { id: 2, name: 'parution', type: 'date' as const, label: fr ? 'Parution' : 'Release' },
          {
            id: 3,
            name: 'tirage',
            type: 'decimal' as const,
            label: fr ? 'Tirage' : 'Print run',
            precision: 2,
          },
          {
            id: 4,
            name: 'relecture',
            type: 'user' as const,
            label: fr ? 'Relecture' : 'Proofreader',
          },
          { id: 5, name: 'rendez_vous', type: 'datetime' as const },
          {
            id: 6,
            name: 'collections',
            type: 'relationship' as const,
            label: 'Collections',
            relatedTable: 'collections',
            relationType: 'many-to-many' as const,
            reciprocalField: 'publications',
            displayField: 'nom',
          },
          {
            id: 7,
            name: 'fichiers',
            type: 'multiple-attachments' as const,
            label: fr ? 'Fichiers' : 'Files',
            bucket: 'couvertures',
          },
          {
            id: 8,
            name: 'reimpression',
            type: 'formula' as const,
            label: fr ? 'Avec réimpression' : 'With reprint',
            formula: 'tirage * 2',
            resultType: 'number',
          },
        ],
        permissions: everyone,
      },
      {
        id: 1302,
        name: 'collections',
        fields: [{ id: 1, name: 'nom', type: 'single-line-text' as const, required: true }],
        permissions: everyone,
      },
    ],
    pages: [
      {
        name: 'publications',
        path: '/publications',
        meta: meta('Publications'),
        components: [
          { type: 'sheet' as const, id: 'publication', dataSource: { table: 'publications' } },
          {
            type: 'table' as const,
            dataSource: { table: 'publications' },
            columns: [{ field: 'titre' }, { field: 'tirage' }, { field: 'reimpression' }],
          },
        ],
      },
      {
        name: 'publication',
        path: '/publications/:id',
        dataSource: { table: 'publications', mode: 'single' as const, param: 'id' },
        meta: meta('Publication'),
        components: [
          {
            type: 'text' as const,
            element: 'p' as const,
            props: { 'data-testid': 'print-run' },
            content: fr ? 'Tirage : $record.tirage milliers' : 'Print run: $record.tirage thousand',
          },
        ],
      },
      {
        name: 'publication-edit',
        path: '/publications/:id/modifier',
        meta: meta(fr ? 'Modifier la publication' : 'Edit the publication'),
        components: [
          {
            type: 'form' as const,
            dataSource: { table: 'publications', mode: 'single' as const, param: 'id' },
            fields: [{ field: 'titre' }, { field: 'parution' }, { field: 'collections' }],
            action: {
              type: 'crud' as const,
              operation: 'update' as const,
              table: 'publications',
              submitLabel: fr ? 'Enregistrer' : 'Save',
            },
          },
        ],
      },
      {
        name: 'agenda',
        path: '/agenda',
        meta: meta('Agenda'),
        components: [
          {
            type: 'event-calendar' as const,
            dataSource: { table: 'publications' },
            dateField: 'rendez_vous',
            defaultView: 'week' as const,
          },
        ],
      },
      {
        name: 'annonces',
        path: '/annonces',
        meta: meta(fr ? 'Annonces' : 'News'),
        components: [
          { type: 'notification-bell' as const },
          {
            type: 'alert' as const,
            props: { variant: 'info' as const, dismissible: true, 'data-testid': 'closing' },
            children: [
              {
                type: 'text' as const,
                element: 'p' as const,
                content: fr
                  ? 'L’atelier ferme le 24 décembre.'
                  : 'The workshop closes on 24 December.',
              },
            ],
          },
        ],
      },
    ],
    forms: [
      {
        id: 1,
        name: 'manuscrit',
        title: fr ? 'Envoyer un manuscrit' : 'Send a manuscript',
        submitTo: { table: 'publications' },
        fields: [
          { kind: 'table-field' as const, column: 'titre' },
          { kind: 'table-field' as const, column: 'fichiers' },
        ],
      },
    ],
  } as const
}

/**
 * Two publications: the notebook, dated and in two collections, and the
 * almanac, whose release date and proofreader are still to come.
 */
const PUBLICATIONS_SEED = [
  "INSERT INTO collections (id, nom) VALUES (1, 'Beaux-arts'), (2, 'Jeunesse')",
  "INSERT INTO publications (id, titre, parution, tirage, rendez_vous) VALUES (1, 'Carnet de reliure', '2025-10-14', 1.25, '2026-06-10 09:00:00')",
  "INSERT INTO publications (id, titre, tirage) VALUES (2, 'Almanach des jardins', 1200.50)",
] as const

/** Boot the publishing desk with its two publications, read by Marion, its editor. */
const openPublishingDesk = async (
  fixtures: {
    readonly startServerWithSchema: (
      app: ReturnType<typeof publishingDeskApp>,
      options?: { readonly freshDatabase?: boolean }
    ) => Promise<unknown>
    readonly executeQuery: (statement: string) => Promise<unknown>
    readonly createAuthenticatedUser: (data: {
      readonly email: string
      readonly name: string
    }) => Promise<unknown>
  },
  lang: Lang,
  translations?: Readonly<Record<string, string>>
): Promise<void> => {
  await fixtures.startServerWithSchema(publishingDeskApp(lang, translations), {
    freshDatabase: true,
  })
  for (const statement of PUBLICATIONS_SEED) await fixtures.executeQuery(statement)
  await fixtures.createAuthenticatedUser({
    email: `marion-${lang}@editions-lumen.example`,
    name: 'Marion Lefort',
  })
}

/** The record panel of one publication, open. */
const publicationPanel = async (page: Page, id: 1 | 2): Promise<Locator> => {
  await page.goto(`/publications?record=${String(id)}`)
  const panel = page.getByRole('dialog')
  await expect(panel.getByRole('textbox', { name: /^(Titre|Title)$/ })).not.toHaveValue('')
  return panel
}

/** File a cover through a file box, and wait for its chip. */
const fileCover = async (page: Page): Promise<void> => {
  await page.locator('input[type="file"][name="fichiers"]').setInputFiles({
    name: 'couverture.png',
    mimeType: 'image/png',
    buffer: Buffer.from('couverture'),
  })
  await expect(page.getByTestId('file-chip-couverture.png')).toBeVisible()
}

test.describe('US-I18N-INTERPRETER-UI-STRINGS-REMAINING-WORDS: the last built-in words of the data components and the sign-in form follow the page language', () => {
  test(
    'APP-I18N-UI-STRINGS-093: on a French page, the kanban column of cards with no stage reads « Sans catégorie », and a list’s and a gallery’s Load More read « Charger plus »',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the French workshop board, the wedding box not yet given a stage
      await startServerWithSchema(workshopBoardApp('fr'))
      await seedJobs(executeQuery)

      // WHEN: a visitor opens the board
      await page.goto('/tableau')

      // THEN: the wedding box sits in a column headed « Sans catégorie »
      const column = unstagedColumn(page)
      await expect(column).toHaveCount(1)
      await expect(column).toContainText('Sans catégorie')
      await expect(column).not.toContainText('Uncategorized')

      // WHEN: she opens the list, which shows two jobs at a time
      await page.goto('/liste')

      // THEN: its link to the rest reads, and is named, « Charger plus »
      await expect(page.getByTestId('job-list')).toContainText('Reliure sur mesure')
      await expect(loadMoreLink(page)).toHaveText('Charger plus')
      await expect(loadMoreLink(page)).toHaveAccessibleName('Charger plus')

      // WHEN: she opens the gallery, which shows two jobs at a time
      await page.goto('/galerie')

      // THEN: its button for the rest reads « Charger plus » too
      await expect(loadMoreButton(page)).toHaveText('Charger plus')
      await expect(loadMoreButton(page)).toHaveAccessibleName('Charger plus')
    }
  )

  test(
    'APP-I18N-UI-STRINGS-094: on a French page, a chart’s date axis names its months in French — « janv. 2026 », « févr. 2026 », « mars 2026 » — never « Jan », « Feb » or « Mar »',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the French workshop board, jobs started in January, February and March 2026
      await startServerWithSchema(workshopBoardApp('fr'))
      await seedJobs(executeQuery)

      // WHEN: a visitor opens the activity chart
      await page.goto('/activite')

      // THEN: the months along its date axis read French
      const labels = await axisLabels(page)
      expect(labels).toContain('janv. 2026')
      expect(labels).toContain('févr. 2026')
      expect(labels).toContain('mars 2026')

      // AND: none of the English month names is left
      expect(labels).not.toMatch(/\b(Jan|Feb|Mar) 2026\b/)
    }
  )

  test(
    'APP-I18N-UI-STRINGS-095: on a French page, the sign-in form says in French that a field is required — « Le champ Mot de passe est obligatoire » — and that an address is mistyped, never half in English',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the French workshop board's sign-in page
      await startServerWithSchema(workshopBoardApp('fr'))

      // WHEN: a visitor presses Se connecter with both fields empty
      const form = await signInMistakes(page)

      // THEN: each empty field is said to be required, wholly in French
      await expect(form.getByText('Le champ E-mail est obligatoire').first()).toBeVisible()
      await expect(form.getByText('Le champ Mot de passe est obligatoire').first()).toBeVisible()
      await expect(form).not.toContainText('is required')

      // WHEN: she types an address with no domain, a password, and presses again
      await form.getByLabel('E-mail', { exact: true }).fill('ines@atelier')
      await form.getByLabel('Mot de passe', { exact: true }).fill(STUDIO_PASSWORD)
      await form.locator('button[type="submit"]').click()

      // THEN: the address is said to be mistyped, in French and addressing her as « vous »
      await expect(
        form.getByText('Saisissez une adresse e-mail valide dans le champ E-mail').first()
      ).toBeVisible()
      await expect(form).not.toContainText('must be a valid email address')
    }
  )

  test(
    'APP-I18N-UI-STRINGS-096: an author renames the kanban’s unstaged column, a list’s and a gallery’s Load More and the sign-in form’s required message under sovrium.<key>',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the French workshop board, whose author renamed four engine words
      await startServerWithSchema(
        workshopBoardApp('fr', {
          'sovrium.kanban.uncategorized': 'À trier',
          'sovrium.list.loadMore': 'Voir les chantiers suivants',
          'sovrium.gallery.loadMore': 'Voir plus de chantiers',
          'sovrium.auth.required': 'Renseignez le champ {label}',
        })
      )
      await seedJobs(executeQuery)

      // WHEN: a visitor opens the board, the list and the gallery
      // THEN: each reads the author's word, not the engine's French
      await page.goto('/tableau')
      await expect(unstagedColumn(page)).toContainText('À trier')
      await expect(unstagedColumn(page)).not.toContainText('Sans catégorie')

      await page.goto('/liste')
      await expect(loadMoreLink(page)).toHaveText('Voir les chantiers suivants')

      await page.goto('/galerie')
      await expect(loadMoreButton(page)).toHaveText('Voir plus de chantiers')

      // WHEN: she presses Se connecter with both fields empty
      const form = await signInMistakes(page)

      // THEN: the required message is the author's, the field's label filled in
      await expect(form.getByText('Renseignez le champ Mot de passe').first()).toBeVisible()
      await expect(form).not.toContainText('Le champ Mot de passe est obligatoire')
    }
  )

  test(
    'APP-I18N-UI-STRINGS-097: on an English page, the unstaged kanban column, a list’s and a gallery’s Load More, the chart’s months and the sign-in form’s messages keep their English words exactly',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the English workshop board
      await startServerWithSchema(workshopBoardApp('en'))
      await seedJobs(executeQuery)

      // WHEN: a visitor opens the board
      await page.goto('/tableau')

      // THEN: the unstaged column reads « Uncategorized »
      await expect(unstagedColumn(page)).toContainText('Uncategorized')

      // AND: the list and the gallery offer « Load More »
      await page.goto('/liste')
      await expect(loadMoreLink(page)).toHaveText('Load More')
      await page.goto('/galerie')
      await expect(loadMoreButton(page)).toHaveText('Load More')

      // AND: the chart's months read « Jan 2026 », « Feb 2026 », « Mar 2026 »
      await page.goto('/activite')
      const labels = await axisLabels(page)
      expect(labels).toContain('Jan 2026')
      expect(labels).toContain('Feb 2026')
      expect(labels).toContain('Mar 2026')

      // AND: the sign-in form's messages keep their English sentences
      const form = await signInMistakes(page)
      await expect(form.getByText('Email is required').first()).toBeVisible()
      await expect(form.getByText('Password is required').first()).toBeVisible()
      await form.getByLabel('Email', { exact: true }).fill('ines@atelier')
      await form.getByLabel('Password', { exact: true }).fill(STUDIO_PASSWORD)
      await form.locator('button[type="submit"]').click()
      await expect(form.getByText('Email must be a valid email address').first()).toBeVisible()
    }
  )

  test(
    'APP-I18N-UI-STRINGS-098: on a French page, the sign-in form refuses a wrong address or password in French — « Adresse e-mail ou mot de passe incorrect » — never the server’s English sentence',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the French workshop board's sign-in page, no account yet opened
      await startServerWithSchema(workshopBoardApp('fr'))

      // WHEN: a visitor signs in with an address no account holds
      const form = await signInRefused(page)

      // THEN: the refusal reads French
      await expect(form.getByRole('alert')).toContainText(
        'Adresse e-mail ou mot de passe incorrect'
      )

      // AND: the server's English sentence is not printed beside it
      await expect(form).not.toContainText('Invalid email or password')
    }
  )

  test(
    'APP-I18N-UI-STRINGS-099: on a French page read on a phone, the data grid’s bottom bar names its one View menu « Affichage »',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the French job register, four jobs, read on a 390 px phone
      await startServerWithSchema(workshopBoardApp('fr'))
      await seedJobs(executeQuery)

      // WHEN: a visitor scrolls to the grid's bottom bar
      const bar = await phoneRegister(page)

      // THEN: the menu folding Group by, Hide fields and Row height is « Affichage »
      const menuButton = bar.getByRole('button', { name: 'Affichage', exact: true })
      await expect(menuButton).toBeVisible()
      await expect(bar.getByRole('button', { name: 'View', exact: true })).toHaveCount(0)

      // AND: opening it lists the three session menus in French, under the same name
      await menuButton.click()
      await expect(
        page.getByRole('menu', { name: 'Affichage', exact: true }).getByRole('menuitem')
      ).toHaveText(['Regrouper par', 'Masquer des champs', 'Hauteur des lignes'])
    }
  )

  test(
    'APP-I18N-UI-STRINGS-100: on a French page, a description list draws a checkbox field as « Oui » or « Non », never « Yes » or « No »',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the French job sheets, the bespoke binding's quote signed, the gilding's not
      await startServerWithSchema(workshopBoardApp('fr'))
      await seedJobs(executeQuery)

      // WHEN: a visitor opens the bespoke binding's sheet
      await page.goto('/chantiers/1')

      // THEN: its signed quote reads « Oui »
      await expect(descriptionOf(page, 'Devis signé')).toHaveText('Oui')

      // WHEN: she opens the gilding's sheet
      await page.goto('/chantiers/2')

      // THEN: its unsigned quote reads « Non »
      await expect(descriptionOf(page, 'Devis signé')).toHaveText('Non')
    }
  )

  test(
    'APP-I18N-UI-STRINGS-101: on a French page, a comments thread resolves a $t: placeholder, and its guest form, its empty state and its section name read French',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the French questions thread under the bespoke binding, open to guests, no question yet
      await startServerWithSchema(workshopBoardApp('fr'))
      await seedJobs(executeQuery)

      // WHEN: a guest opens it
      await page.goto('/questions')

      // THEN: the composer's placeholder is the author's French, not the raw key
      const form = guestForm(page)
      await expect(form.locator('textarea')).toHaveAttribute(
        'placeholder',
        'Posez votre question sur ce chantier…'
      )
      await expect(page.locator('[placeholder^="$t:"]')).toHaveCount(0)

      // AND: the guest form's labels read French
      await expect(form.getByLabel('Nom', { exact: true })).toBeVisible()
      await expect(form.getByLabel('E-mail', { exact: true })).toBeVisible()
      await expect(form.getByLabel('Commentaire', { exact: true })).toBeVisible()
      await expect(form).not.toContainText(/\b(Name|Email|Comment)\b/)

      // AND: the empty thread says so in French, under a French name
      const thread = questionsThread(page)
      await expect(thread).toContainText('Aucun commentaire pour le moment')
      await expect(thread).not.toContainText('No comments yet')
      await expect(thread).toHaveAccessibleName('Commentaires')
    }
  )

  test(
    'APP-I18N-UI-STRINGS-102: an author renames the sign-in refusal, the grid’s View menu, a checkbox’s Yes and No and the guest form’s labels under sovrium.<key>',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the French workshop board, whose author renamed eight engine words
      await startServerWithSchema(
        workshopBoardApp('fr', {
          'sovrium.auth.invalidCredentials': 'Identifiants inconnus, vérifiez votre saisie',
          'sovrium.datatable.viewOptions': 'Options de vue',
          'sovrium.checkbox.yes': 'Signé',
          'sovrium.checkbox.no': 'En attente',
          'sovrium.comments.guestName': 'Votre nom',
          'sovrium.comments.guestEmail': 'Votre adresse',
          'sovrium.comments.guestComment': 'Votre question',
          'sovrium.comments.noComments': 'Pas encore de question sur ce chantier',
        })
      )
      await seedJobs(executeQuery)

      // WHEN: a visitor signs in with an address no account holds
      // THEN: the refusal is the author's
      const form = await signInRefused(page)
      await expect(form.getByRole('alert')).toContainText(
        'Identifiants inconnus, vérifiez votre saisie'
      )
      await expect(form).not.toContainText('Adresse e-mail ou mot de passe incorrect')

      // WHEN: she reads the register on a phone
      // THEN: its View menu carries the author's name
      const bar = await phoneRegister(page)
      await expect(bar.getByRole('button', { name: 'Options de vue', exact: true })).toBeVisible()

      // WHEN: she opens a signed and an unsigned job sheet
      // THEN: the quote reads the author's words
      await page.setViewportSize({ width: 1280, height: 800 })
      await page.goto('/chantiers/1')
      await expect(descriptionOf(page, 'Devis signé')).toHaveText('Signé')
      await page.goto('/chantiers/2')
      await expect(descriptionOf(page, 'Devis signé')).toHaveText('En attente')

      // WHEN: she opens the questions thread as a guest
      // THEN: the guest form and the empty state carry the author's words
      await page.goto('/questions')
      const guest = guestForm(page)
      await expect(guest.getByLabel('Votre nom', { exact: true })).toBeVisible()
      await expect(guest.getByLabel('Votre adresse', { exact: true })).toBeVisible()
      await expect(guest.getByLabel('Votre question', { exact: true })).toBeVisible()
      await expect(questionsThread(page)).toContainText('Pas encore de question sur ce chantier')
    }
  )

  test(
    'APP-I18N-UI-STRINGS-103: on an English page, the sign-in refusal, the grid’s View menu, a checkbox’s Yes and No and the comments thread keep their English words exactly, and a $t: placeholder resolves in English',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the English workshop board
      await startServerWithSchema(workshopBoardApp('en'))
      await seedJobs(executeQuery)

      // WHEN: a visitor signs in with an address no account holds
      // THEN: the refusal reads « Invalid email or password »
      const form = await signInRefused(page)
      await expect(form.getByRole('alert')).toContainText('Invalid email or password')

      // AND: the register's phone menu is « View »
      const bar = await phoneRegister(page)
      await expect(bar.getByRole('button', { name: 'View', exact: true })).toBeVisible()

      // AND: the job sheets read « Yes » and « No »
      await page.setViewportSize({ width: 1280, height: 800 })
      await page.goto('/chantiers/1')
      await expect(descriptionOf(page, 'Quote signed')).toHaveText('Yes')
      await page.goto('/chantiers/2')
      await expect(descriptionOf(page, 'Quote signed')).toHaveText('No')

      // AND: the questions thread resolves its placeholder in English and keeps its English words
      await page.goto('/questions')
      const guest = guestForm(page)
      await expect(guest.locator('textarea')).toHaveAttribute(
        'placeholder',
        'Ask a question about this job…'
      )
      await expect(guest.getByLabel('Name', { exact: true })).toBeVisible()
      await expect(guest.getByLabel('Email', { exact: true })).toBeVisible()
      await expect(guest.getByLabel('Comment', { exact: true })).toBeVisible()
      const thread = questionsThread(page)
      await expect(thread).toContainText('No comments yet')
      await expect(thread).toHaveAccessibleName('Comments')
    }
  )

  // ── The quote book: GitHub #625, #705, #677, #669 ─────────────────

  test(
    'APP-I18N-UI-STRINGS-104: on a French page, the guest comment form refuses an empty name, address and comment in French — « Le champ Nom est obligatoire » — never « Name is required »',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the French questions thread, open to guests
      await startServerWithSchema(workshopBoardApp('fr'))
      await seedJobs(executeQuery)
      await page.goto('/questions')

      // WHEN: a guest sends the form empty
      const form = guestForm(page)
      await form.locator('button[type="submit"]').click()

      // THEN: the form names each missing field in French, with its French label
      await expect(form).toContainText('Le champ Nom est obligatoire')
      await expect(form).toContainText('Le champ E-mail est obligatoire')
      await expect(form).toContainText('Le champ Commentaire est obligatoire')
      // AND: none of the script's English sentences is left
      await expect(form).not.toContainText(/is required|Enter a valid email/)
    }
  )

  test(
    'APP-I18N-UI-STRINGS-105: on a French page, a data grid names a ticked checkbox cell « Oui » and an unticked one « Non »',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the French quote register, one quote signed and one not
      await startServerWithSchema(quoteBookApp('fr'))
      await seedQuotes(executeQuery)

      // WHEN: a reader opens the register
      await page.goto('/devis-registre')
      await expect(page.getByRole('table')).toContainText('Reliure sur mesure')

      // THEN: the signed cell is announced « Oui », the unsigned one « Non »
      await expect(signedCell(page, 'Reliure sur mesure').getByRole('img')).toHaveAccessibleName(
        'Oui'
      )
      await expect(signedCell(page, 'Dorure à chaud').getByRole('img')).toHaveAccessibleName('Non')
      await expect(page.getByRole('table').getByRole('img', { name: /^(Yes|No)$/ })).toHaveCount(0)
    }
  )

  test(
    'APP-I18N-UI-STRINGS-106: on a French page, a record drawer’s Comments tab on a record nobody has commented reads « Aucun commentaire pour le moment »',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the French quote book, read by a signed-in admin, no comment yet
      await startServerWithSchema(quoteBookApp('fr'))
      await seedQuotes(executeQuery)
      await createAuthenticatedAdmin({
        email: 'marion@atelier-lumen.example',
        name: 'Marion Lefort',
      })

      // WHEN: she opens the binding quote's Comments tab
      await page.goto('/devis?record=1&tab=comments')
      const drawer = page.getByRole('dialog')
      const comments = drawer.getByRole('tabpanel')

      // THEN: the empty thread says so in French
      await expect(comments).toContainText('Aucun commentaire pour le moment')
      await expect(drawer).not.toContainText('No comments yet')
    }
  )

  test(
    'APP-I18N-UI-STRINGS-107: on a French page, the sign-up form refuses an address that already holds an account in French — « Un compte existe déjà avec cette adresse e-mail »',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ page, startServerWithSchema, signUp }) => {
      // GIVEN: the French sign-up page, and Marion already holding an account
      await startServerWithSchema(quoteBookApp('fr'))
      await signUp({
        email: 'marion@atelier-lumen.example',
        password: QUOTE_PASSWORD,
        name: 'Marion',
      })
      await page.context().clearCookies()

      // WHEN: someone signs up again with her address
      const form = await signUpTwice(page, 'marion@atelier-lumen.example')

      // THEN: the refusal reads French, and the server's English sentence is not printed
      await expect(form.getByRole('alert')).toHaveText(
        'Nous n’avons pas pu créer de compte avec cette adresse. Si elle en a déjà un, connectez-vous ou réinitialisez votre mot de passe.'
      )
      await expect(form).not.toContainText(/already exists|another email/i)
    }
  )

  test(
    'APP-I18N-UI-STRINGS-108: on a French page, the placeholder a dialog and a record drawer serve before they mount reads « Chargement… », never « Loading... »',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the French help page with its dialog, and the quote book's drawer
      await startServerWithSchema(quoteBookApp('fr'))
      await seedQuotes(executeQuery)

      // WHEN: the pages are served, before any island mounts
      const help = await servedHtml(page, '/aide')
      const quotes = await servedHtml(page, '/devis?record=1')

      // THEN: each placeholder reads French
      expect(islandPlaceholder(help, 'dialog')).toBe('Chargement…')
      expect(islandPlaceholder(quotes, 'record-drawer')).toBe('Chargement…')
      // AND: no served placeholder is left in English
      expect(help).not.toContain('<p>Loading...</p>')
      expect(quotes).not.toContain('<p>Loading...</p>')
    }
  )

  test(
    'APP-I18N-UI-STRINGS-109: on a French page, a code block’s copy button is named « Copier » and confirms « Copié », and a copyLabel written inside props renames it',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ page, context, startServerWithSchema }) => {
      // GIVEN: the French help page, its two commands
      await context.grantPermissions(['clipboard-read', 'clipboard-write'])
      await startServerWithSchema(quoteBookApp('fr'))
      await page.goto('/aide')

      // THEN: the default copy button is named in French
      const install = page.locator('[data-code-copy-scope]').filter({ hasText: 'bun install' })
      const copy = install.getByRole('button', { name: 'Copier', exact: true })
      await expect(copy).toBeVisible()

      // AND: the author's copyLabel, written inside props, names the second one
      const start = page.locator('[data-code-copy-scope]').filter({ hasText: 'bun run start' })
      await expect(start.getByRole('button', { name: 'Copier la commande' })).toBeVisible()

      // WHEN: the reader copies the first command
      await copy.click()

      // THEN: the confirmation is announced in French
      await expect(install.locator('[role="status"]')).toHaveText('Copié')
      await expect(page.getByRole('button', { name: /^Copy/ })).toHaveCount(0)
    }
  )

  test(
    'APP-I18N-UI-STRINGS-110: on a French page, a data grid’s column summary puts a no-break space before its colon — « Total : 1 200,00 € »',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the French quote register, 850 € and 350 € quoted
      await startServerWithSchema(quoteBookApp('fr'))
      await seedQuotes(executeQuery)

      // WHEN: a reader opens it
      await page.goto('/devis-registre')

      // THEN: the summary reads the French way, a no-break space before the colon
      const summary = page.locator('[data-summary-field="montant"]')
      await expect(summary).toContainText('Total : ')
      await expect(summary).toContainText(/1\s200,00\s€/)
      await expect(summary).not.toContainText('Total:')
    }
  )

  test(
    'APP-I18N-UI-STRINGS-111: on a French page, a select in a crud form offers « Choisir… » as its empty row, and an author renames it under sovrium.select.placeholder',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the French status form of the binding quote
      await startServerWithSchema(quoteBookApp('fr'))
      await seedQuotes(executeQuery)

      // WHEN: the reader opens the status select
      const options = await statusOptions(page)

      // THEN: its empty row reads the engine's French word, then the two statuses
      await expect(options).toHaveText(['Choisir…', 'Envoyé', 'Accepté'])

      // WHEN: the author renames the empty row
      await startServerWithSchema(
        quoteBookApp('fr', { 'sovrium.select.placeholder': 'Choisir un statut' }),
        { freshDatabase: true }
      )
      await seedQuotes(executeQuery)

      // THEN: the select offers the author's words instead
      await expect(await statusOptions(page)).toHaveText(['Choisir un statut', 'Envoyé', 'Accepté'])
    }
  )

  test(
    'APP-I18N-UI-STRINGS-114: on an English page, the guest form’s refusals, a grid’s checkbox cell, the empty Comments tab, the sign-up refusal, the overlay placeholder, the copy button, the summary colon and the crud select keep their English words exactly',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({
      page,
      context,
      startServerWithSchema,
      executeQuery,
      signUp,
      createAuthenticatedAdmin,
    }) => {
      // GIVEN: the English questions thread
      await startServerWithSchema(workshopBoardApp('en'))
      await seedJobs(executeQuery)
      await page.goto('/questions')

      // WHEN: a guest sends the form empty
      const guest = guestForm(page)
      await guest.locator('button[type="submit"]').click()

      // THEN: the guest form refuses in English
      await expect(guest).toContainText('Name is required')
      await expect(guest).toContainText('Email is required')
      await expect(guest).toContainText('Comment is required')

      // GIVEN: the English quote book
      await context.grantPermissions(['clipboard-read', 'clipboard-write'])
      await startServerWithSchema(quoteBookApp('en'), { freshDatabase: true })
      await seedQuotes(executeQuery)

      // THEN: the grid's checkbox cells, and its summary, keep their English words
      await page.goto('/devis-registre')
      await expect(signedCell(page, 'Reliure sur mesure').getByRole('img')).toHaveAccessibleName(
        'Yes'
      )
      await expect(signedCell(page, 'Dorure à chaud').getByRole('img')).toHaveAccessibleName('No')
      await expect(page.locator('[data-summary-field="montant"]')).toContainText('Total: ')

      // AND: the served placeholders and the copy button keep their English words
      expect(islandPlaceholder(await servedHtml(page, '/aide'), 'dialog')).toBe('Loading...')
      await page.goto('/aide')
      const install = page.locator('[data-code-copy-scope]').filter({ hasText: 'bun install' })
      const copy = install.getByRole('button', { name: 'Copy', exact: true })
      await copy.click()
      await expect(install.locator('[role="status"]')).toHaveText('Copied')

      // AND: the crud select keeps « Select... »
      await expect(await statusOptions(page)).toHaveText(['Select...', 'Sent', 'Accepted'])

      // AND: the sign-up refusal reads the engine's English sentence, never the server's
      await signUp({
        email: 'marion@atelier-lumen.example',
        password: QUOTE_PASSWORD,
        name: 'Marion',
      })
      await page.context().clearCookies()
      const signUpForm = await signUpTwice(page, 'marion@atelier-lumen.example')
      await expect(signUpForm.getByRole('alert')).toHaveText(
        'We could not create an account with this address. If it already has one, sign in or reset your password.'
      )

      // AND: the empty Comments tab keeps « No comments yet »
      await createAuthenticatedAdmin({ email: 'ines@atelier-lumen.example', name: 'Inès Garnier' })
      await page.goto('/devis?record=1&tab=comments')
      await expect(page.getByRole('dialog').getByRole('tabpanel')).toContainText('No comments yet')
    }
  )

  test.describe('a reader in Paris', () => {
    test.use({ timezoneId: 'Europe/Paris', locale: 'fr-FR' })

    test(
      'APP-I18N-UI-STRINGS-112: on a French page, a datetime reads one spelling in a data grid, a record field and a description list, at the hour of the field’s timeZone',
      { tag: ['@spec', '@domain:internationalization'] },
      async ({ page, startServerWithSchema, executeQuery }) => {
        // GIVEN: a workshop at 17:00 UTC, its field kept in Paris time
        await startServerWithSchema(agendaApp('Europe/Paris'))
        await seedWorkshop(executeQuery)

        // WHEN: a reader in Paris reads it in the grid, in a list and on its own page
        const [grid, list, detail] = await startReadings(page)

        // THEN: the three surfaces read one spelling, at 18:00
        expect(grid).toContain('18:00')
        expect(list).toBe(grid)
        expect(detail).toBe(grid)
        expect(grid).not.toContain('17:00')
      }
    )

    test(
      'APP-I18N-UI-STRINGS-113: a datetime field with timeZone: local reads in the reader’s browser zone on every surface, never the UTC hour',
      { tag: ['@spec', '@domain:internationalization'] },
      async ({ page, startServerWithSchema, executeQuery }) => {
        // GIVEN: the same workshop, its field kept in the reader's own zone
        await startServerWithSchema(agendaApp('local'))
        await seedWorkshop(executeQuery)

        // WHEN: a reader in Paris reads it
        const readings = await startReadings(page)

        // THEN: every surface reads her hour, 18:00, and none the UTC 17:00
        for (const reading of readings) {
          expect(reading).toContain('18:00')
          expect(reading).not.toContain('17:00')
        }
      }
    )

    test(
      'APP-I18N-UI-STRINGS-115: a time-only reading of a datetime prints the time alone in a data grid, a record field and a description list, on the clock the field’s timeFormat names and at its timeZone',
      { tag: ['@spec', '@domain:internationalization'] },
      async ({ page, startServerWithSchema, executeQuery }) => {
        // GIVEN: the workshop agenda reads only the start time, the field kept in
        // Paris time on a 24-hour clock
        await startServerWithSchema(
          agendaApp('Europe/Paris', { format: 'time', timeFormat: '24-hour' })
        )
        await seedWorkshop(executeQuery)

        // WHEN: a reader in Paris reads it on the three surfaces
        const twentyFour = await startReadings(page, CLOCK_TIME)

        // THEN: each prints the Paris hour alone — no date, no UTC 17:00
        for (const reading of twentyFour) expect(reading).toBe('18:00')

        // GIVEN: the same agenda, the field now on a 12-hour clock
        await startServerWithSchema(
          agendaApp('Europe/Paris', { format: 'time', timeFormat: '12-hour' }),
          { freshDatabase: true }
        )
        await seedWorkshop(executeQuery)

        // WHEN: she reads it again
        const twelve = await startReadings(page, CLOCK_TIME)

        // THEN: the three surfaces read one 12-hour spelling of six in the
        // evening, never the 24-hour 18:00 and never a date
        expect(twelve[0]).toMatch(/^0?6:00\s?PM$/)
        expect(twelve[1]).toBe(twelve[0])
        expect(twelve[2]).toBe(twelve[0])
      }
    )
  })

  test(
    'APP-I18N-UI-STRINGS-116: on a French page, an awaited automation button whose run outlasts the request budget reads « Lancé. La suite se poursuit en arrière-plan. », never the English sentence, and an author renames it under sovrium.action.startedInBackground',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ page, startServerWithSchema }) => {
      test.setTimeout(90_000)
      // GIVEN: a French workshop page whose button regenerates the month's
      // invoices and waits for it, a run of twelve seconds
      await startServerWithSchema(invoiceRunApp())
      await page.goto('/facturation')
      const regenerate = page.getByRole('button', { name: 'Régénérer les factures du mois' })
      await expect(regenerate).toBeEnabled()

      // WHEN: the bookkeeper presses it
      await regenerate.click()

      // THEN: before the run ends, the page says in French that it goes on in the background
      await expect(page.getByText('Lancé. La suite se poursuit en arrière-plan.')).toBeVisible({
        timeout: 11_000,
      })
      await expect(page.getByText('Started. It finishes in the background.')).toHaveCount(0)

      // WHEN: the author renames the sentence, and the bookkeeper presses again
      await startServerWithSchema(
        invoiceRunApp({
          'sovrium.action.startedInBackground':
            'Facturation lancée, vous pouvez continuer à travailler.',
        }),
        { freshDatabase: true }
      )
      await page.goto('/facturation')
      await expect(regenerate).toBeEnabled()
      await regenerate.click()

      // THEN: the page reads the author's words instead
      await expect(
        page.getByText('Facturation lancée, vous pouvez continuer à travailler.')
      ).toBeVisible({ timeout: 11_000 })
    }
  )

  test(
    'APP-I18N-UI-STRINGS-118: on a French page, the calendar a record panel’s date box opens names its month, its weekdays, its days and its two month buttons in French',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: the notebook, released on 14 October 2025, open in its panel
      await openPublishingDesk(
        { startServerWithSchema, executeQuery, createAuthenticatedUser },
        'fr'
      )
      const panel = await publicationPanel(page, 1)

      // WHEN: the editor opens the calendar of its release date
      await panel.getByRole('button', { name: 'Choisir une date' }).click()
      const month = page.getByRole('grid')
      const calendar = page.locator('[data-slot="calendar"]')
      await expect(month).toBeVisible()

      // THEN: the month, the weekdays and the day read French
      await expect(calendar).toContainText('octobre 2025')
      await expect(month).toContainText('lun.')
      await expect(month.getByRole('button', { name: /^mardi 14 octobre 2025/ })).toBeVisible()
      await expect(calendar).not.toContainText(/October|Mon/)

      // AND: so do the two buttons that change the month
      await expect(calendar.getByRole('button', { name: 'Mois précédent' })).toBeVisible()
      await calendar.getByRole('button', { name: 'Mois suivant' }).click()
      await expect(calendar).toContainText('novembre 2025')
      await expect(calendar.getByRole('button', { name: /Month/ })).toHaveCount(0)
    }
  )

  test(
    'APP-I18N-UI-STRINGS-119: on a French page, an empty date box shows how to write a date in French letters, « JJ/MM/AAAA », in a record panel and in a form',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: the almanac, whose release date is still to come
      await openPublishingDesk(
        { startServerWithSchema, executeQuery, createAuthenticatedUser },
        'fr'
      )

      // WHEN: the editor opens its panel, then its edit form
      const panel = await publicationPanel(page, 2)

      // THEN: both empty boxes ask for the day, the month and the year in French
      await expect(panel.getByRole('textbox', { name: 'Parution' })).toHaveAttribute(
        'placeholder',
        'JJ/MM/AAAA'
      )
      await page.goto('/publications/2/modifier')
      await expect(page.getByRole('textbox', { name: 'Parution' })).toHaveAttribute(
        'placeholder',
        'JJ/MM/AAAA'
      )
    }
  )

  test(
    'APP-I18N-UI-STRINGS-120: an address nobody claims is answered in the reader’s language — « Page introuvable », « Retour à l’accueil » — never « Page not found »',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: a French app that writes no not-found page of its own
      await openPublishingDesk(
        { startServerWithSchema, executeQuery, createAuthenticatedUser },
        'fr'
      )

      // WHEN: the editor follows a link to a page that is gone
      const answer = await page.goto('/publicatons')

      // THEN: the page says so in French, and is declared French
      expect(answer?.status()).toBe(404)
      await expect(page.locator('html')).toHaveAttribute('lang', /^fr/)
      await expect(page).toHaveTitle('404 - Page introuvable')
      await expect(page.getByText('Page introuvable', { exact: true })).toBeVisible()
      await expect(page.getByRole('link', { name: 'Retour à l’accueil' })).toHaveAttribute(
        'href',
        '/'
      )
      await expect(page.locator('body')).not.toContainText(/Page not found|Go back home/)
    }
  )

  test(
    'APP-I18N-UI-STRINGS-121: on a French page, a calendar’s week view names no part of itself « Timed »',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: the French desk's week of appointments
      await openPublishingDesk(
        { startServerWithSchema, executeQuery, createAuthenticatedUser },
        'fr'
      )

      // WHEN: the editor opens it
      await page.goto('/agenda')
      const calendar = page.locator('[data-component="event-calendar"]')

      // THEN: the row of hours is named « Horaires », beside the French all-day row
      await expect(calendar.getByText('Toute la journée')).toHaveCount(1)
      await expect(calendar.getByText('Horaires', { exact: true })).toHaveCount(1)
      await expect(calendar.getByText('Timed', { exact: true })).toHaveCount(0)
    }
  )

  test(
    'APP-I18N-UI-STRINGS-122: on a French page, a decimal is written with a comma in a grid and in a sentence, its digits as stored',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: print runs of 1.25 and 1200.50 thousand copies, a reprint doubling each
      await openPublishingDesk(
        { startServerWithSchema, executeQuery, createAuthenticatedUser },
        'fr'
      )

      // WHEN: the editor reads the list, then the notebook's own page
      await page.goto('/publications')
      const cell = (title: string, field: string) =>
        page.getByRole('row').filter({ hasText: title }).locator(`td[data-field="${field}"]`)

      // THEN: each reads a comma, and no thousands are grouped
      await expect(cell('Carnet de reliure', 'tirage')).toHaveText('1,25')
      await expect(cell('Almanach des jardins', 'tirage')).toHaveText(/^1200,50?$/)
      await expect(cell('Carnet de reliure', 'reimpression')).toHaveText(/^2,50?$/)
      await page.goto('/publications/1')
      await expect(page.getByTestId('print-run')).toHaveText('Tirage : 1,25 milliers')
    }
  )

  test(
    'APP-I18N-UI-STRINGS-123: on a French page, an edit form is named « Modifier : Publication », never « Edit Publication »',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: the French publishing desk
      await openPublishingDesk(
        { startServerWithSchema, executeQuery, createAuthenticatedUser },
        'fr'
      )

      // WHEN: the editor opens the notebook's edit form
      await page.goto('/publications/1/modifier')

      // THEN: a screen reader names the form in French, before and after it wakes
      await expect(page.getByRole('form', { name: /^Modifier\s: Publication$/ })).toBeVisible()
      await expect(page.getByRole('textbox', { name: 'Titre' })).toHaveValue('Carnet de reliure')
      await expect(page.getByRole('form', { name: /^Modifier\s: Publication$/ })).toBeVisible()
      await expect(page.getByRole('form', { name: /Edit/ })).toHaveCount(0)
    }
  )

  test(
    'APP-I18N-UI-STRINGS-124: on a French page, the button that takes away a linked record or a file is named « Retirer : … », in a record panel, in a form and on a form’s own page',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: the French publishing desk
      await openPublishingDesk(
        { startServerWithSchema, executeQuery, createAuthenticatedUser },
        'fr'
      )

      // WHEN: the editor links the notebook to a collection in its edit form
      await page.goto('/publications/1/modifier')
      const picker = page.getByRole('combobox', { name: 'Collections' })
      await picker.click()
      await page.getByRole('option', { name: 'Beaux-arts' }).click()

      // THEN: the chip's button reads French
      await expect(page.getByRole('button', { name: /^Retirer\s: Beaux-arts$/ })).toBeVisible()
      await expect(page.getByRole('button', { name: /^Remove/ })).toHaveCount(0)

      // WHEN: she does the same in its panel
      const panel = await publicationPanel(page, 1)
      await panel.getByRole('combobox', { name: 'Collections' }).click()
      await page.getByRole('option', { name: 'Jeunesse' }).click()

      // THEN: the panel's chip reads French too
      await expect(panel.getByRole('button', { name: /^Retirer\s: Jeunesse$/ })).toBeVisible()
      await expect(panel.getByRole('button', { name: /^Remove/ })).toHaveCount(0)

      // WHEN: an author adds her cover on the form's own page
      await page.goto('/forms/manuscrit')
      await fileCover(page)

      // THEN: the file's button reads French
      await expect(page.getByRole('button', { name: /^Retirer\s: couverture\.png$/ })).toBeVisible()
      await expect(page.getByRole('button', { name: /^Remove/ })).toHaveCount(0)
    }
  )

  test(
    'APP-I18N-UI-STRINGS-125: on a French page, a people picker that names nobody says « personne », never « nobody »',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: the almanac, which no one proofreads yet
      await openPublishingDesk(
        { startServerWithSchema, executeQuery, createAuthenticatedUser },
        'fr'
      )

      // WHEN: the editor opens its panel
      const panel = await publicationPanel(page, 2)

      // THEN: the picker says so in French
      await expect(
        panel.getByRole('button', { name: 'Relecture, personne', exact: true })
      ).toBeVisible()
      await expect(panel.getByRole('button', { name: /nobody/ })).toHaveCount(0)
    }
  )

  test(
    'APP-I18N-UI-STRINGS-126: on a French page, an alert’s close button and a bell that declares no words read French',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: a French page with an alert to close and a bell with no words of its own
      await openPublishingDesk(
        { startServerWithSchema, executeQuery, createAuthenticatedUser },
        'fr'
      )
      await page.goto('/annonces')

      // WHEN: the editor opens the bell, which has nothing for her
      await page.getByRole('button', { name: /^Notifications/ }).click()

      // THEN: it says so in French
      const bell = page.getByRole('dialog', { name: 'Notifications' })
      await expect(bell).toContainText('Aucune notification')
      await expect(bell).not.toContainText(/No notifications|Mark all read/)
      await page.keyboard.press('Escape')

      // AND: the alert's button is named « Fermer », and closes it
      await page.getByTestId('closing').getByRole('button', { name: 'Fermer' }).click()
      await expect(page.getByTestId('closing')).toBeHidden()
    }
  )

  test(
    'APP-I18N-UI-STRINGS-127: an author renames the not-found page’s words, an edit form’s name and an empty bell under sovrium.<key>',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: a French desk whose author rewords four of the engine's words
      await openPublishingDesk(
        { startServerWithSchema, executeQuery, createAuthenticatedUser },
        'fr',
        {
          'sovrium.page.notFound': 'Cette page a été retirée du catalogue',
          'sovrium.page.backHome': 'Revenir au catalogue',
          'sovrium.form.editNamed': 'Fiche {label}',
          'sovrium.bell.empty': 'Rien de neuf à l’atelier',
        }
      )

      // WHEN: the editor meets them
      // THEN: each reads the author's words
      await page.goto('/publicatons')
      await expect(page.getByText('Cette page a été retirée du catalogue')).toBeVisible()
      await expect(page.getByRole('link', { name: 'Revenir au catalogue' })).toBeVisible()
      await page.goto('/publications/1/modifier')
      await expect(page.getByRole('form', { name: 'Fiche Publication' })).toBeVisible()
      await page.goto('/annonces')
      await page.getByRole('button', { name: /^Notifications/ }).click()
      await expect(page.getByRole('dialog', { name: 'Notifications' })).toContainText(
        'Rien de neuf à l’atelier'
      )
    }
  )

  test(
    'APP-I18N-UI-STRINGS-128: on an English page, the not-found page, a decimal, an edit form’s name, an alert, a bell, a file’s button, an empty date box and an empty people picker keep their English words exactly',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: the publishing desk in English
      await openPublishingDesk(
        { startServerWithSchema, executeQuery, createAuthenticatedUser },
        'en'
      )

      // WHEN: she walks the same pages
      // THEN: every word is the English one
      await page.goto('/publicatons')
      await expect(page).toHaveTitle('404 - Not Found')
      await expect(page.getByText('Page not found', { exact: true })).toBeVisible()
      await expect(page.getByRole('link', { name: 'Go back home' })).toBeVisible()
      await page.goto('/publications/1')
      await expect(page.getByTestId('print-run')).toHaveText('Print run: 1.25 thousand')
      await page.goto('/publications/1/modifier')
      await expect(page.getByRole('form', { name: 'Edit Publication' })).toBeVisible()
      await page.goto('/annonces')
      await expect(
        page.getByTestId('closing').getByRole('button', { name: 'Dismiss' })
      ).toBeVisible()
      await page.getByRole('button', { name: /^Notifications/ }).click()
      await expect(page.getByRole('dialog', { name: 'Notifications' })).toContainText(
        'No notifications'
      )
      await page.goto('/forms/manuscrit')
      await fileCover(page)
      await expect(page.getByRole('button', { name: 'Remove couverture.png' })).toBeVisible()
      const panel = await publicationPanel(page, 2)
      await expect(panel.getByRole('textbox', { name: 'Release' })).toHaveAttribute(
        'placeholder',
        'DD/MM/YYYY'
      )
      await expect(
        panel.getByRole('button', { name: 'Proofreader, nobody', exact: true })
      ).toBeVisible()
    }
  )

  test(
    'APP-I18N-UI-STRINGS-REGRESSION-11: the kanban’s unstaged column, the list’s and gallery’s Load More, the chart’s months and the sign-in form’s messages follow the page language, French and English, and an author renames them',
    { tag: ['@regression', '@domain:internationalization'] },
    async ({
      page,
      context,
      browser,
      startServerWithSchema,
      executeQuery,
      signUp,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
    }) => {
      // GIVEN: the French workshop board — one boot serves the three French steps
      await startServerWithSchema(workshopBoardApp('fr'))
      await seedJobs(executeQuery)

      await test.step('APP-I18N-UI-STRINGS-093: the unstaged column and both Load More read French', async () => {
        await page.goto('/tableau')
        await expect(unstagedColumn(page)).toContainText('Sans catégorie')
        await expect(unstagedColumn(page)).not.toContainText('Uncategorized')
        await page.goto('/liste')
        await expect(loadMoreLink(page)).toHaveText('Charger plus')
        await page.goto('/galerie')
        await expect(loadMoreButton(page)).toHaveText('Charger plus')
      })

      await test.step('APP-I18N-UI-STRINGS-093: an endless list and gallery count the jobs they hold in French', async () => {
        await page.goto('/liste-continue')
        await expect(loadedCount(page)).toHaveText(/^\d+ sur 4 chargés$/)
        await page.goto('/galerie-continue')
        await expect(loadedCount(page)).toHaveText(/^\d+ sur 4 chargés$/)
      })

      await test.step('APP-I18N-UI-STRINGS-094: the chart names its months in French', async () => {
        await page.goto('/activite')
        const labels = await axisLabels(page)
        expect(labels).toContain('janv. 2026')
        expect(labels).toContain('févr. 2026')
        expect(labels).toContain('mars 2026')
        expect(labels).not.toMatch(/\b(Jan|Feb|Mar) 2026\b/)
      })

      await test.step('APP-I18N-UI-STRINGS-095: the sign-in form’s messages read wholly French', async () => {
        const form = await signInMistakes(page)
        await expect(form.getByText('Le champ Mot de passe est obligatoire').first()).toBeVisible()
        await expect(form).not.toContainText('is required')
        await form.getByLabel('E-mail', { exact: true }).fill('ines@atelier')
        await form.getByLabel('Mot de passe', { exact: true }).fill(STUDIO_PASSWORD)
        await form.locator('button[type="submit"]').click()
        await expect(
          form.getByText('Saisissez une adresse e-mail valide dans le champ E-mail').first()
        ).toBeVisible()
      })

      await test.step('APP-I18N-UI-STRINGS-098: the sign-in form refuses a wrong address or password in French', async () => {
        const form = await signInRefused(page)
        await expect(form.getByRole('alert')).toContainText(
          'Adresse e-mail ou mot de passe incorrect'
        )
        await expect(form).not.toContainText('Invalid email or password')
      })

      await test.step('APP-I18N-UI-STRINGS-099: the grid’s phone View menu is « Affichage »', async () => {
        const bar = await phoneRegister(page)
        const menuButton = bar.getByRole('button', { name: 'Affichage', exact: true })
        await expect(menuButton).toBeVisible()
        await expect(bar.getByRole('button', { name: 'View', exact: true })).toHaveCount(0)
        await menuButton.click()
        await expect(
          page.getByRole('menu', { name: 'Affichage', exact: true }).getByRole('menuitem')
        ).toHaveText(['Regrouper par', 'Masquer des champs', 'Hauteur des lignes'])
        await page.keyboard.press('Escape')
        await page.setViewportSize({ width: 1280, height: 800 })
      })

      await test.step('APP-I18N-UI-STRINGS-100: a description list draws a checkbox as « Oui » or « Non »', async () => {
        await page.goto('/chantiers/1')
        await expect(descriptionOf(page, 'Devis signé')).toHaveText('Oui')
        await page.goto('/chantiers/2')
        await expect(descriptionOf(page, 'Devis signé')).toHaveText('Non')
      })

      await test.step('APP-I18N-UI-STRINGS-101: a comments thread resolves its $t: placeholder and reads French', async () => {
        await page.goto('/questions')
        const form = guestForm(page)
        await expect(form.locator('textarea')).toHaveAttribute(
          'placeholder',
          'Posez votre question sur ce chantier…'
        )
        await expect(page.locator('[placeholder^="$t:"]')).toHaveCount(0)
        await expect(form.getByLabel('Nom', { exact: true })).toBeVisible()
        await expect(form.getByLabel('E-mail', { exact: true })).toBeVisible()
        await expect(form.getByLabel('Commentaire', { exact: true })).toBeVisible()
        await expect(form).not.toContainText(/\b(Name|Email|Comment)\b/)
        const thread = questionsThread(page)
        await expect(thread).toContainText('Aucun commentaire pour le moment')
        await expect(thread).not.toContainText('No comments yet')
        await expect(thread).toHaveAccessibleName('Commentaires')
      })

      await test.step('APP-I18N-UI-STRINGS-104: the guest form refuses an empty name, address and comment in French', async () => {
        await page.goto('/questions')
        const form = guestForm(page)
        await form.locator('button[type="submit"]').click()
        await expect(form).toContainText('Le champ Nom est obligatoire')
        await expect(form).toContainText('Le champ E-mail est obligatoire')
        await expect(form).toContainText('Le champ Commentaire est obligatoire')
        await expect(form).not.toContainText(/is required|Enter a valid email/)
      })

      await test.step('APP-I18N-UI-STRINGS-096: an author renames the words under sovrium.<key>', async () => {
        await startServerWithSchema(
          workshopBoardApp('fr', {
            'sovrium.kanban.uncategorized': 'À trier',
            'sovrium.list.loadMore': 'Voir les chantiers suivants',
            'sovrium.gallery.loadMore': 'Voir plus de chantiers',
            'sovrium.auth.required': 'Renseignez le champ {label}',
            'sovrium.auth.invalidCredentials': 'Identifiants inconnus, vérifiez votre saisie',
            'sovrium.datatable.viewOptions': 'Options de vue',
            'sovrium.checkbox.yes': 'Signé',
            'sovrium.checkbox.no': 'En attente',
            'sovrium.comments.guestName': 'Votre nom',
            'sovrium.comments.guestEmail': 'Votre adresse',
            'sovrium.comments.guestComment': 'Votre question',
            'sovrium.comments.noComments': 'Pas encore de question sur ce chantier',
          }),
          { freshDatabase: true }
        )
        await seedJobs(executeQuery)
        await page.goto('/tableau')
        await expect(unstagedColumn(page)).toContainText('À trier')
        await page.goto('/liste')
        await expect(loadMoreLink(page)).toHaveText('Voir les chantiers suivants')
        await page.goto('/galerie')
        await expect(loadMoreButton(page)).toHaveText('Voir plus de chantiers')
        const form = await signInMistakes(page)
        await expect(form.getByText('Renseignez le champ Mot de passe').first()).toBeVisible()
      })

      await test.step('APP-I18N-UI-STRINGS-102: an author renames the sign-in refusal, the View menu, the checkbox words and the guest form', async () => {
        const form = await signInRefused(page)
        await expect(form.getByRole('alert')).toContainText(
          'Identifiants inconnus, vérifiez votre saisie'
        )
        await expect(form).not.toContainText('Adresse e-mail ou mot de passe incorrect')
        const bar = await phoneRegister(page)
        await expect(bar.getByRole('button', { name: 'Options de vue', exact: true })).toBeVisible()
        await page.setViewportSize({ width: 1280, height: 800 })
        await page.goto('/chantiers/1')
        await expect(descriptionOf(page, 'Devis signé')).toHaveText('Signé')
        await page.goto('/chantiers/2')
        await expect(descriptionOf(page, 'Devis signé')).toHaveText('En attente')
        await page.goto('/questions')
        const guest = guestForm(page)
        await expect(guest.getByLabel('Votre nom', { exact: true })).toBeVisible()
        await expect(guest.getByLabel('Votre adresse', { exact: true })).toBeVisible()
        await expect(guest.getByLabel('Votre question', { exact: true })).toBeVisible()
        await expect(questionsThread(page)).toContainText('Pas encore de question sur ce chantier')
      })

      await test.step('APP-I18N-UI-STRINGS-097: an English page keeps its English words', async () => {
        await startServerWithSchema(workshopBoardApp('en'), { freshDatabase: true })
        await seedJobs(executeQuery)
        await page.goto('/tableau')
        await expect(unstagedColumn(page)).toContainText('Uncategorized')
        await page.goto('/liste')
        await expect(loadMoreLink(page)).toHaveText('Load More')
        await page.goto('/liste-continue')
        await expect(loadedCount(page)).toHaveText(/^\d+ of 4 loaded$/)
        await page.goto('/activite')
        expect(await axisLabels(page)).toContain('Jan 2026')
        const form = await signInMistakes(page)
        await expect(form.getByText('Password is required').first()).toBeVisible()
      })

      await test.step('APP-I18N-UI-STRINGS-103: an English page keeps the refusal, the View menu, Yes and No and the thread in English', async () => {
        const form = await signInRefused(page)
        await expect(form.getByRole('alert')).toContainText('Invalid email or password')
        const bar = await phoneRegister(page)
        await expect(bar.getByRole('button', { name: 'View', exact: true })).toBeVisible()
        await page.setViewportSize({ width: 1280, height: 800 })
        await page.goto('/chantiers/1')
        await expect(descriptionOf(page, 'Quote signed')).toHaveText('Yes')
        await page.goto('/chantiers/2')
        await expect(descriptionOf(page, 'Quote signed')).toHaveText('No')
        await page.goto('/questions')
        const guest = guestForm(page)
        await expect(guest.locator('textarea')).toHaveAttribute(
          'placeholder',
          'Ask a question about this job…'
        )
        await expect(guest.getByLabel('Name', { exact: true })).toBeVisible()
        await expect(guest.getByLabel('Email', { exact: true })).toBeVisible()
        await expect(guest.getByLabel('Comment', { exact: true })).toBeVisible()
        const thread = questionsThread(page)
        await expect(thread).toContainText('No comments yet')
        await expect(thread).toHaveAccessibleName('Comments')
      })

      await test.step('APP-I18N-UI-STRINGS-114: an English guest form keeps its English refusals', async () => {
        await page.goto('/questions')
        const guest = guestForm(page)
        await guest.locator('button[type="submit"]').click()
        await expect(guest).toContainText('Name is required')
        await expect(guest).toContainText('Email is required')
        await expect(guest).toContainText('Comment is required')
      })

      // GIVEN: the French quote book — one boot serves its French steps
      await test.step('APP-I18N-UI-STRINGS-105: a grid names a ticked checkbox cell « Oui » and an unticked one « Non »', async () => {
        await context.grantPermissions(['clipboard-read', 'clipboard-write'])
        await startServerWithSchema(quoteBookApp('fr'), { freshDatabase: true })
        await seedQuotes(executeQuery)
        await page.goto('/devis-registre')
        await expect(page.getByRole('table')).toContainText('Reliure sur mesure')
        await expect(signedCell(page, 'Reliure sur mesure').getByRole('img')).toHaveAccessibleName(
          'Oui'
        )
        await expect(signedCell(page, 'Dorure à chaud').getByRole('img')).toHaveAccessibleName(
          'Non'
        )
        await expect(page.getByRole('table').getByRole('img', { name: /^(Yes|No)$/ })).toHaveCount(
          0
        )
      })

      await test.step('APP-I18N-UI-STRINGS-107: the sign-up form refuses a taken address in French', async () => {
        await signUp({
          email: 'marion@atelier-lumen.example',
          password: QUOTE_PASSWORD,
          name: 'Marion',
        })
        await page.context().clearCookies()
        const form = await signUpTwice(page, 'marion@atelier-lumen.example')
        await expect(form.getByRole('alert')).toHaveText(
          'Nous n’avons pas pu créer de compte avec cette adresse. Si elle en a déjà un, connectez-vous ou réinitialisez votre mot de passe.'
        )
        await expect(form).not.toContainText(/already exists|another email/i)
      })

      await test.step('APP-I18N-UI-STRINGS-106: a drawer’s empty Comments tab reads French', async () => {
        await createAuthenticatedAdmin({
          email: 'ines@atelier-lumen.example',
          name: 'Inès Garnier',
        })
        await page.goto('/devis?record=1&tab=comments')
        const drawer = page.getByRole('dialog')
        await expect(drawer.getByRole('tabpanel')).toContainText('Aucun commentaire pour le moment')
        await expect(drawer).not.toContainText('No comments yet')
        await page.context().clearCookies()
      })

      await test.step('APP-I18N-UI-STRINGS-108: a dialog’s and a drawer’s served placeholder reads « Chargement… »', async () => {
        const help = await servedHtml(page, '/aide')
        const quotes = await servedHtml(page, '/devis?record=1')
        expect(islandPlaceholder(help, 'dialog')).toBe('Chargement…')
        expect(islandPlaceholder(quotes, 'record-drawer')).toBe('Chargement…')
        expect(help).not.toContain('<p>Loading...</p>')
        expect(quotes).not.toContain('<p>Loading...</p>')
      })

      await test.step('APP-I18N-UI-STRINGS-109: a code block’s copy button reads « Copier », confirms « Copié », and a copyLabel in props renames it', async () => {
        await page.goto('/aide')
        const install = page.locator('[data-code-copy-scope]').filter({ hasText: 'bun install' })
        const copy = install.getByRole('button', { name: 'Copier', exact: true })
        await expect(copy).toBeVisible()
        const start = page.locator('[data-code-copy-scope]').filter({ hasText: 'bun run start' })
        await expect(start.getByRole('button', { name: 'Copier la commande' })).toBeVisible()
        await copy.click()
        await expect(install.locator('[role="status"]')).toHaveText('Copié')
        await expect(page.getByRole('button', { name: /^Copy/ })).toHaveCount(0)
      })

      await test.step('APP-I18N-UI-STRINGS-110: a column summary sets a no-break space before its colon', async () => {
        await page.goto('/devis-registre')
        const summary = page.locator('[data-summary-field="montant"]')
        await expect(summary).toContainText('Total : ')
        await expect(summary).toContainText(/1\s200,00\s€/)
        await expect(summary).not.toContainText('Total:')
      })

      await test.step('APP-I18N-UI-STRINGS-111: a crud form’s select offers « Choisir… » as its empty row', async () => {
        await expect(await statusOptions(page)).toHaveText(['Choisir…', 'Envoyé', 'Accepté'])
      })

      await test.step('APP-I18N-UI-STRINGS-111: an author renames the empty row under sovrium.select.placeholder', async () => {
        await startServerWithSchema(
          quoteBookApp('fr', { 'sovrium.select.placeholder': 'Choisir un statut' }),
          { freshDatabase: true }
        )
        await seedQuotes(executeQuery)
        await expect(await statusOptions(page)).toHaveText([
          'Choisir un statut',
          'Envoyé',
          'Accepté',
        ])
      })

      await test.step('APP-I18N-UI-STRINGS-114: an English quote book keeps its English words exactly', async () => {
        await startServerWithSchema(quoteBookApp('en'), { freshDatabase: true })
        await seedQuotes(executeQuery)
        await page.goto('/devis-registre')
        await expect(signedCell(page, 'Reliure sur mesure').getByRole('img')).toHaveAccessibleName(
          'Yes'
        )
        await expect(signedCell(page, 'Dorure à chaud').getByRole('img')).toHaveAccessibleName('No')
        await expect(page.locator('[data-summary-field="montant"]')).toContainText('Total: ')
        expect(islandPlaceholder(await servedHtml(page, '/aide'), 'dialog')).toBe('Loading...')
        await page.goto('/aide')
        const install = page.locator('[data-code-copy-scope]').filter({ hasText: 'bun install' })
        await install.getByRole('button', { name: 'Copy', exact: true }).click()
        await expect(install.locator('[role="status"]')).toHaveText('Copied')
        await expect(await statusOptions(page)).toHaveText(['Select...', 'Sent', 'Accepted'])
        await signUp({
          email: 'marion@atelier-lumen.example',
          password: QUOTE_PASSWORD,
          name: 'Marion',
        })
        await page.context().clearCookies()
        const signUpForm = await signUpTwice(page, 'marion@atelier-lumen.example')
        await expect(signUpForm.getByRole('alert')).toHaveText(
          'We could not create an account with this address. If it already has one, sign in or reset your password.'
        )
        await createAuthenticatedAdmin({
          email: 'ines@atelier-lumen.example',
          name: 'Inès Garnier',
        })
        await page.goto('/devis?record=1&tab=comments')
        await expect(page.getByRole('dialog').getByRole('tabpanel')).toContainText(
          'No comments yet'
        )
      })

      await test.step('APP-I18N-UI-STRINGS-112: a reader in Paris reads one datetime spelling on every surface, at the field’s zone', async () => {
        await startServerWithSchema(agendaApp('Europe/Paris'), { freshDatabase: true })
        await seedWorkshop(executeQuery)
        await page.goto('/agenda')
        const paris = await browser.newContext({
          timezoneId: 'Europe/Paris',
          locale: 'fr-FR',
          baseURL: new URL(page.url()).origin,
        })
        try {
          const [grid, list, detail] = await startReadings(await paris.newPage())
          expect(grid).toContain('18:00')
          expect(list).toBe(grid)
          expect(detail).toBe(grid)
          expect(grid).not.toContain('17:00')
        } finally {
          await paris.close()
        }
      })

      await test.step('APP-I18N-UI-STRINGS-113: a field on timeZone: local reads in the reader’s browser zone on every surface, never the UTC hour', async () => {
        await startServerWithSchema(agendaApp('local'), { freshDatabase: true })
        await seedWorkshop(executeQuery)
        await page.goto('/agenda')
        const paris = await browser.newContext({
          timezoneId: 'Europe/Paris',
          locale: 'fr-FR',
          baseURL: new URL(page.url()).origin,
        })
        try {
          for (const reading of await startReadings(await paris.newPage())) {
            expect(reading).toContain('18:00')
            expect(reading).not.toContain('17:00')
          }
        } finally {
          await paris.close()
        }
      })

      await test.step('APP-I18N-UI-STRINGS-115: a time-only reading prints the time alone on the 12-hour clock the field’s timeFormat names, alike on the three surfaces', async () => {
        await startServerWithSchema(
          agendaApp('Europe/Paris', { format: 'time', timeFormat: '12-hour' }),
          { freshDatabase: true }
        )
        await seedWorkshop(executeQuery)
        await page.goto('/agenda')
        const paris = await browser.newContext({
          timezoneId: 'Europe/Paris',
          locale: 'fr-FR',
          baseURL: new URL(page.url()).origin,
        })
        try {
          const twelve = await startReadings(await paris.newPage(), CLOCK_TIME)
          expect(twelve[0]).toMatch(/^0?6:00\s?PM$/)
          expect(twelve[1]).toBe(twelve[0])
          expect(twelve[2]).toBe(twelve[0])
        } finally {
          await paris.close()
        }
      })

      await test.step('APP-I18N-UI-STRINGS-116: an awaited automation button past the request budget reads its French status, and an author renames it', async () => {
        await startServerWithSchema(invoiceRunApp(), { freshDatabase: true })
        await page.goto('/facturation')
        const regenerate = page.getByRole('button', { name: 'Régénérer les factures du mois' })
        await expect(regenerate).toBeEnabled()
        await regenerate.click()
        await expect(page.getByText('Lancé. La suite se poursuit en arrière-plan.')).toBeVisible({
          timeout: 11_000,
        })
        await expect(page.getByText('Started. It finishes in the background.')).toHaveCount(0)
        await startServerWithSchema(
          invoiceRunApp({
            'sovrium.action.startedInBackground':
              'Facturation lancée, vous pouvez continuer à travailler.',
          }),
          { freshDatabase: true }
        )
        await page.goto('/facturation')
        await expect(regenerate).toBeEnabled()
        await regenerate.click()
        await expect(
          page.getByText('Facturation lancée, vous pouvez continuer à travailler.')
        ).toBeVisible({ timeout: 11_000 })
      })

      // One French boot of the publishing desk serves 118 to 126
      await openPublishingDesk(
        { startServerWithSchema, executeQuery, createAuthenticatedUser },
        'fr'
      )

      await test.step('APP-I18N-UI-STRINGS-118: the calendar a record panel’s date box opens reads wholly French', async () => {
        const panel = await publicationPanel(page, 1)

        // WHEN: the editor opens the calendar of its release date
        await panel.getByRole('button', { name: 'Choisir une date' }).click()
        const month = page.getByRole('grid')
        const calendar = page.locator('[data-slot="calendar"]')
        await expect(month).toBeVisible()

        // THEN: the month, the weekdays and the day read French
        await expect(calendar).toContainText('octobre 2025')
        await expect(month).toContainText('lun.')
        await expect(month.getByRole('button', { name: /^mardi 14 octobre 2025/ })).toBeVisible()
        await expect(calendar).not.toContainText(/October|Mon/)

        // AND: so do the two buttons that change the month
        await expect(calendar.getByRole('button', { name: 'Mois précédent' })).toBeVisible()
        await calendar.getByRole('button', { name: 'Mois suivant' }).click()
        await expect(calendar).toContainText('novembre 2025')
        await expect(calendar.getByRole('button', { name: /Month/ })).toHaveCount(0)
      })

      await test.step('APP-I18N-UI-STRINGS-119: an empty date box asks for « JJ/MM/AAAA » in a panel and in a form', async () => {
        // WHEN: the editor opens its panel, then its edit form
        const panel = await publicationPanel(page, 2)

        // THEN: both empty boxes ask for the day, the month and the year in French
        await expect(panel.getByRole('textbox', { name: 'Parution' })).toHaveAttribute(
          'placeholder',
          'JJ/MM/AAAA'
        )
        await page.goto('/publications/2/modifier')
        await expect(page.getByRole('textbox', { name: 'Parution' })).toHaveAttribute(
          'placeholder',
          'JJ/MM/AAAA'
        )
      })

      await test.step('APP-I18N-UI-STRINGS-120: an address nobody claims is answered in French', async () => {
        // WHEN: the editor follows a link to a page that is gone
        const answer = await page.goto('/publicatons')

        // THEN: the page says so in French, and is declared French
        expect(answer?.status()).toBe(404)
        await expect(page.locator('html')).toHaveAttribute('lang', /^fr/)
        await expect(page).toHaveTitle('404 - Page introuvable')
        await expect(page.getByText('Page introuvable', { exact: true })).toBeVisible()
        await expect(page.getByRole('link', { name: 'Retour à l’accueil' })).toHaveAttribute(
          'href',
          '/'
        )
        await expect(page.locator('body')).not.toContainText(/Page not found|Go back home/)
      })

      await test.step('APP-I18N-UI-STRINGS-121: the week view names its hours « Horaires »', async () => {
        // WHEN: the editor opens it
        await page.goto('/agenda')
        const calendar = page.locator('[data-component="event-calendar"]')

        // THEN: the row of hours is named « Horaires », beside the French all-day row
        await expect(calendar.getByText('Toute la journée')).toHaveCount(1)
        await expect(calendar.getByText('Horaires', { exact: true })).toHaveCount(1)
        await expect(calendar.getByText('Timed', { exact: true })).toHaveCount(0)
      })

      await test.step('APP-I18N-UI-STRINGS-122: a decimal is written with a comma, its digits as stored', async () => {
        // WHEN: the editor reads the list, then the notebook's own page
        await page.goto('/publications')
        const cell = (title: string, field: string) =>
          page.getByRole('row').filter({ hasText: title }).locator(`td[data-field="${field}"]`)

        // THEN: each reads a comma, and no thousands are grouped
        await expect(cell('Carnet de reliure', 'tirage')).toHaveText('1,25')
        await expect(cell('Almanach des jardins', 'tirage')).toHaveText(/^1200,50?$/)
        await expect(cell('Carnet de reliure', 'reimpression')).toHaveText(/^2,50?$/)
        await page.goto('/publications/1')
        await expect(page.getByTestId('print-run')).toHaveText('Tirage : 1,25 milliers')
      })

      await test.step('APP-I18N-UI-STRINGS-123: an edit form is named « Modifier : Publication »', async () => {
        // WHEN: the editor opens the notebook's edit form
        await page.goto('/publications/1/modifier')

        // THEN: a screen reader names the form in French, before and after it wakes
        await expect(page.getByRole('form', { name: /^Modifier\s: Publication$/ })).toBeVisible()
        await expect(page.getByRole('textbox', { name: 'Titre' })).toHaveValue('Carnet de reliure')
        await expect(page.getByRole('form', { name: /^Modifier\s: Publication$/ })).toBeVisible()
        await expect(page.getByRole('form', { name: /Edit/ })).toHaveCount(0)
      })

      await test.step('APP-I18N-UI-STRINGS-124: the button that takes away a linked record or a file is named « Retirer : … »', async () => {
        // WHEN: the editor links the notebook to a collection in its edit form
        await page.goto('/publications/1/modifier')
        const picker = page.getByRole('combobox', { name: 'Collections' })
        await picker.click()
        await page.getByRole('option', { name: 'Beaux-arts' }).click()

        // THEN: the chip's button reads French
        await expect(page.getByRole('button', { name: /^Retirer\s: Beaux-arts$/ })).toBeVisible()
        await expect(page.getByRole('button', { name: /^Remove/ })).toHaveCount(0)

        // WHEN: she does the same in its panel
        const panel = await publicationPanel(page, 1)
        await panel.getByRole('combobox', { name: 'Collections' }).click()
        await page.getByRole('option', { name: 'Jeunesse' }).click()

        // THEN: the panel's chip reads French too
        await expect(panel.getByRole('button', { name: /^Retirer\s: Jeunesse$/ })).toBeVisible()
        await expect(panel.getByRole('button', { name: /^Remove/ })).toHaveCount(0)

        // WHEN: an author adds her cover on the form's own page
        await page.goto('/forms/manuscrit')
        await fileCover(page)

        // THEN: the file's button reads French
        await expect(
          page.getByRole('button', { name: /^Retirer\s: couverture\.png$/ })
        ).toBeVisible()
        await expect(page.getByRole('button', { name: /^Remove/ })).toHaveCount(0)
      })

      await test.step('APP-I18N-UI-STRINGS-125: a people picker that names nobody says « personne »', async () => {
        // WHEN: the editor opens its panel
        const panel = await publicationPanel(page, 2)

        // THEN: the picker says so in French
        await expect(
          panel.getByRole('button', { name: 'Relecture, personne', exact: true })
        ).toBeVisible()
        await expect(panel.getByRole('button', { name: /nobody/ })).toHaveCount(0)
      })

      await test.step('APP-I18N-UI-STRINGS-126: an alert’s close button and a bell with no words of its own read French', async () => {
        await page.goto('/annonces')

        // WHEN: the editor opens the bell, which has nothing for her
        await page.getByRole('button', { name: /^Notifications/ }).click()

        // THEN: it says so in French
        const bell = page.getByRole('dialog', { name: 'Notifications' })
        await expect(bell).toContainText('Aucune notification')
        await expect(bell).not.toContainText(/No notifications|Mark all read/)
        await page.keyboard.press('Escape')

        // AND: the alert's button is named « Fermer », and closes it
        await page.getByTestId('closing').getByRole('button', { name: 'Fermer' }).click()
        await expect(page.getByTestId('closing')).toBeHidden()
      })

      await test.step('APP-I18N-UI-STRINGS-127: an author renames the not-found page, an edit form’s name and an empty bell', async () => {
        await openPublishingDesk(
          { startServerWithSchema, executeQuery, createAuthenticatedUser },
          'fr',
          {
            'sovrium.page.notFound': 'Cette page a été retirée du catalogue',
            'sovrium.page.backHome': 'Revenir au catalogue',
            'sovrium.form.editNamed': 'Fiche {label}',
            'sovrium.bell.empty': 'Rien de neuf à l’atelier',
          }
        )

        // WHEN: the editor meets them
        // THEN: each reads the author's words
        await page.goto('/publicatons')
        await expect(page.getByText('Cette page a été retirée du catalogue')).toBeVisible()
        await expect(page.getByRole('link', { name: 'Revenir au catalogue' })).toBeVisible()
        await page.goto('/publications/1/modifier')
        await expect(page.getByRole('form', { name: 'Fiche Publication' })).toBeVisible()
        await page.goto('/annonces')
        await page.getByRole('button', { name: /^Notifications/ }).click()
        await expect(page.getByRole('dialog', { name: 'Notifications' })).toContainText(
          'Rien de neuf à l’atelier'
        )
      })

      await test.step('APP-I18N-UI-STRINGS-128: an English page keeps its English words exactly', async () => {
        await openPublishingDesk(
          { startServerWithSchema, executeQuery, createAuthenticatedUser },
          'en'
        )

        // WHEN: she walks the same pages
        // THEN: every word is the English one
        await page.goto('/publicatons')
        await expect(page).toHaveTitle('404 - Not Found')
        await expect(page.getByText('Page not found', { exact: true })).toBeVisible()
        await expect(page.getByRole('link', { name: 'Go back home' })).toBeVisible()
        await page.goto('/publications/1')
        await expect(page.getByTestId('print-run')).toHaveText('Print run: 1.25 thousand')
        await page.goto('/publications/1/modifier')
        await expect(page.getByRole('form', { name: 'Edit Publication' })).toBeVisible()
        await page.goto('/annonces')
        await expect(
          page.getByTestId('closing').getByRole('button', { name: 'Dismiss' })
        ).toBeVisible()
        await page.getByRole('button', { name: /^Notifications/ }).click()
        await expect(page.getByRole('dialog', { name: 'Notifications' })).toContainText(
          'No notifications'
        )
        await page.goto('/forms/manuscrit')
        await fileCover(page)
        await expect(page.getByRole('button', { name: 'Remove couverture.png' })).toBeVisible()
        const panel = await publicationPanel(page, 2)
        await expect(panel.getByRole('textbox', { name: 'Release' })).toHaveAttribute(
          'placeholder',
          'DD/MM/YYYY'
        )
        await expect(
          panel.getByRole('button', { name: 'Proofreader, nobody', exact: true })
        ).toBeVisible()
      })
    }
  )
})
