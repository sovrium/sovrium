/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { generateSync } from 'otplib'
import { saveConsoleLanguage } from '@/specs/admin/console/_helpers'
import { test, expect } from '@/specs/fixtures'
import { waitForIslandReady } from '@/specs/fixtures/island'
import { createLocalOidcProvider, type LocalOidcProvider } from '@/specs/fixtures/sso-oidc-provider'
import { commitFilterRow, pickFilterField } from '@/specs/helpers/filter-bar-rows'
import { serveWithoutPageData } from '@/specs/helpers/first-answers'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for the filter bar's vocabulary and the data components' error
 * states, read from the interpreter string catalogue in the page language.
 *
 * Source story: docs/user-stories/as-developer/internationalization/interpreter-ui-strings-islands.md
 *   → US-I18N-INTERPRETER-UI-STRINGS-ISLANDS
 * Parent story: docs/user-stories/as-developer/internationalization/interpreter-ui-strings.md
 *
 * The engine's own words follow the page language in two places: the filter bar's condition builder
 * and chips (each operator, the two ends of a range, the Apply button, the value control's name)
 * and the notice a data component draws when its read fails or its binding is missing. Each French
 * criterion also asserts the English word is gone, and the English criterion holds an English page
 * to the exact English words, so swapping one hard-coded language for the other fails one half or
 * the other.
 */

/** A page language and the strings the fixture app writes in it. */
type Lang = 'en' | 'fr'

/** The invoices the fixtures file: three amounts, three due dates, two statuses. */
const INVOICES = [
  { client: 'Maison Ferrand', montant: 120, echeance: '2026-11-05', statut: 'a-regler' },
  { client: 'Brasserie Aubert', montant: 480, echeance: '2026-11-20', statut: 'reglee' },
  { client: 'Librairie Colline', montant: 900, echeance: '2026-12-01', statut: 'a-regler' },
] as const

/**
 * Atelier Lumen's invoice book, in `lang`: a filter bar over a grid, and a
 * dashboard of every table-bound data component. `translations` are the
 * author's overrides for that language.
 */
const invoiceBookApp = (lang: Lang, translations?: Readonly<Record<string, string>>) => {
  const fr = lang === 'fr'
  const pageLang = fr ? 'fr-FR' : 'en-GB'
  return {
    name: `atelier-lumen-invoices-${lang}`,
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    languages: {
      default: lang,
      supported: [
        fr
          ? ({ code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' } as const)
          : ({ code: 'en', locale: 'en-GB', label: 'English', direction: 'ltr' } as const),
      ],
      ...(translations ? { translations: { [lang]: translations } } : {}),
    },
    tables: [
      {
        id: 701,
        name: 'factures',
        fields: [
          { id: 1, name: 'client', type: 'single-line-text', required: true },
          { id: 2, name: 'montant', type: 'integer' },
          { id: 3, name: 'echeance', type: 'date' },
          {
            id: 4,
            name: 'statut',
            type: 'single-select',
            options: [{ value: 'a-regler' }, { value: 'reglee' }],
          },
        ],
        permissions: { read: 'all', create: ['admin'], update: ['admin'], delete: ['admin'] },
      },
    ],
    pages: [
      {
        name: 'factures',
        path: '/factures',
        meta: {
          lang: pageLang,
          title: fr ? 'Factures' : 'Invoices',
          description: fr ? 'Le carnet de factures' : 'The invoice book',
        },
        components: [
          {
            type: 'filter-bar',
            props: { 'data-testid': 'invoice-filters' },
            publishes: { bindTo: 'factures' },
            fields: [
              { name: 'client', label: 'Client', kind: 'text' },
              { name: 'montant', label: fr ? 'Montant' : 'Amount', kind: 'number' },
              { name: 'echeance', label: fr ? 'Échéance' : 'Due', kind: 'date' },
              {
                name: 'statut',
                label: fr ? 'Statut' : 'Status',
                kind: 'select',
                options: [
                  { value: 'a-regler', label: fr ? 'À régler' : 'Outstanding' },
                  { value: 'reglee', label: fr ? 'Réglée' : 'Paid' },
                ],
              },
            ],
          },
          {
            type: 'table',
            props: { 'data-testid': 'invoice-grid' },
            dataSource: { table: 'factures', bindTo: 'factures', sharedFilter: {} },
            columns: [
              { field: 'client', label: 'Client' },
              { field: 'montant', label: fr ? 'Montant' : 'Amount' },
            ],
          },
        ],
      },
      {
        name: 'tableau',
        path: '/tableau',
        meta: {
          lang: pageLang,
          title: fr ? 'Tableau de bord' : 'Dashboard',
          description: fr ? 'Les factures en un coup d’œil' : 'The invoices at a glance',
        },
        components: [
          {
            type: 'kpi',
            label: fr ? 'Factures' : 'Invoices',
            props: { 'data-testid': 'invoice-count' },
            dataSource: { table: 'factures' },
            kpiAggregate: { function: 'count' },
          },
          // A distinct count is answered by the aggregate read alone, never
          // drawn by the server, so this KPI reads in the browser on load: the
          // one whose failure the error criteria drive
          {
            type: 'kpi',
            label: fr ? 'Clients facturés' : 'Clients billed',
            props: { 'data-testid': 'invoice-clients' },
            dataSource: { table: 'factures' },
            kpiAggregate: { function: 'countDistinct', field: 'client' },
          },
          {
            type: 'chart',
            props: { 'data-testid': 'invoice-chart' },
            dataSource: { table: 'factures' },
            chartType: 'bar',
            xAxis: { field: 'client' },
            yAxis: { field: 'montant' },
          },
          {
            type: 'kanban',
            props: { 'data-testid': 'invoice-board' },
            dataSource: { table: 'factures' },
            kanbanGroupBy: { field: 'statut' },
          },
          {
            type: 'timeline',
            dataSource: { table: 'factures' },
            props: { 'data-testid': 'invoice-timeline', startField: 'echeance' },
          },
          {
            type: 'event-calendar',
            props: { 'data-testid': 'invoice-calendar' },
            dataSource: { table: 'factures' },
            dateField: 'echeance',
            labelField: 'client',
          },
        ],
      },
      {
        name: 'brouillon',
        path: '/brouillon',
        meta: {
          lang: pageLang,
          title: fr ? 'Brouillon' : 'Draft',
          description: fr ? 'Un tableau de bord inachevé' : 'An unfinished dashboard',
        },
        components: [
          {
            type: 'kpi',
            label: fr ? 'Factures' : 'Invoices',
            props: { 'data-testid': 'draft-kpi' },
          },
          {
            type: 'kanban',
            props: { 'data-testid': 'draft-board' },
            dataSource: { table: 'factures' },
          },
          {
            type: 'timeline',
            dataSource: { table: 'factures' },
            props: { 'data-testid': 'draft-timeline' },
          },
        ],
      },
    ],
  } as const
}

/** File the three invoices through the records API, as the signed-in admin. */
const fileInvoices = async (page: Page): Promise<void> => {
  for (const invoice of INVOICES) {
    const created = await page.request.post('/api/tables/factures/records', { data: invoice })
    expect(created.status()).toBe(201)
  }
}

/** The invoice grid's data rows. */
const invoiceRows = (page: Page) =>
  page.getByTestId('invoice-grid').locator('tbody tr[data-row-id]')

/** Open the invoice book with its filter bar hydrated and every invoice listed. */
const openInvoiceBook = async (page: Page) => {
  await page.goto('/factures')
  await waitForIslandReady(page, '[data-island="filter-bar"]')
  await expect(invoiceRows(page)).toHaveCount(3)
  return page.getByTestId('invoice-filters')
}

/** Open the condition builder (its add button is named by `addLabel`) and pick `field`. */
const pickField = async (page: Page, addLabel: string, field: string) => {
  const bar = page.getByTestId('invoice-filters')
  await pickFilterField(bar, field)
  return bar
}

/** Every read of the invoice table — its records and its aggregates. */
const INVOICE_READS = /\/api\/tables\/factures\/(records|aggregate)/

/** A server fault, as the records API answers one. */
const SERVER_FAULT = {
  status: 500,
  contentType: 'application/json',
  body: JSON.stringify({ success: false, message: 'Internal server error' }),
} as const

/**
 * Answer every read of the invoice table with a server fault, whichever door it
 * takes: a direct GET, or a batch (`POST /api/reads`) carrying one, which the
 * page then sends again as single GETs, faulted in turn. The dashboard is
 * served without its data block, as when the server's own read of it failed
 * and was left out, so its components read after load, where the fault lands;
 * otherwise they would start from the answers the server drew in the page.
 */
const failInvoiceReads = async (page: Page): Promise<void> => {
  await serveWithoutPageData(page, '/tableau')
  await page.route(INVOICE_READS, (route) =>
    route.request().method() === 'GET' ? route.fulfill(SERVER_FAULT) : route.continue()
  )
  await page.route('**/api/reads', (route) =>
    (route.request().postData() ?? '').includes('/api/tables/factures/')
      ? route.fulfill(SERVER_FAULT)
      : route.continue()
  )
}

/**
 * Atelier Lumen's studio, in `lang`: the surfaces whose own words this file's
 * second half holds to the page language. Each page carries one of them —
 *
 * - `/projets`: a gallery, a timeline and a chart over an empty project table;
 * - `/dossiers`: a tree of client folders, with no authored name;
 * - `/devis` and `/devis/:id/signer`: the quotes, each with a reminder button,
 *   and the signature pad a client signs one with;
 * - `/pieces`: two drop zones and one plain upload button with no label;
 * - `/organisation`: the access matrix and map, read from the admin graph;
 * - `/assistant`: a chat with the studio's bookkeeping agent.
 *
 * `translations` are the author's overrides for that language.
 */
const studioApp = (lang: Lang, translations?: Readonly<Record<string, string>>) => {
  const fr = lang === 'fr'
  const pageLang = fr ? 'fr-FR' : 'en-GB'
  const meta = (title: string, description: string) => ({ lang: pageLang, title, description })
  return {
    name: `atelier-lumen-studio-${lang}`,
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    languages: {
      default: lang,
      supported: [
        fr
          ? ({ code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' } as const)
          : ({ code: 'en', locale: 'en-GB', label: 'English', direction: 'ltr' } as const),
      ],
      ...(translations ? { translations: { [lang]: translations } } : {}),
    },
    tables: [
      {
        id: 801,
        name: 'projets',
        fields: [
          { id: 1, name: 'titre', type: 'single-line-text', required: true },
          { id: 2, name: 'debut', type: 'date' },
          { id: 3, name: 'budget', type: 'integer' },
        ],
        permissions: { read: 'all', create: ['admin'], update: ['admin'], delete: ['admin'] },
      },
      {
        id: 802,
        name: 'dossiers',
        fields: [
          { id: 1, name: 'nom', type: 'single-line-text', required: true },
          { id: 2, name: 'parent', type: 'relationship', relatedTable: 'dossiers' },
        ],
        permissions: { read: 'all', create: ['admin'], update: ['admin'], delete: ['admin'] },
      },
      {
        id: 803,
        name: 'devis',
        fields: [
          { id: 1, name: 'client', type: 'single-line-text', required: true },
          { id: 2, name: 'montant_ttc', type: 'single-line-text' },
          { id: 3, name: 'signature_client', type: 'signature' },
          {
            id: 4,
            name: 'relancer',
            type: 'button',
            label: fr ? 'Relancer' : 'Send a reminder',
            action: 'automation',
            automation: 'relance-devis',
          },
        ],
        permissions: { read: 'authenticated', update: 'authenticated' },
      },
      {
        id: 804,
        name: 'relances',
        fields: [{ id: 1, name: 'note', type: 'single-line-text' }],
      },
    ],
    automations: [
      {
        name: 'relance-devis',
        trigger: { type: 'manual', requiredRole: 'admin' },
        actions: [
          {
            name: 'noterLaRelance',
            type: 'record',
            operator: 'create',
            props: { table: 'relances', data: { note: 'relance envoyée' } },
          },
        ],
      },
    ],
    agents: [
      {
        name: 'comptable',
        role: 'member',
        systemPrompt: 'Tu réponds aux questions sur les devis et les factures de l’Atelier Lumen.',
      },
    ],
    pages: [
      {
        name: 'projets',
        path: '/projets',
        meta: fr
          ? meta('Projets', 'Les chantiers de l’atelier')
          : meta('Projects', 'The studio’s projects'),
        components: [
          {
            type: 'gallery',
            props: { 'data-testid': 'project-gallery' },
            dataSource: { table: 'projets' },
            galleryCard: { children: [{ type: 'text', element: 'h3', content: '$record.titre' }] },
          },
          {
            type: 'timeline',
            dataSource: { table: 'projets' },
            props: { 'data-testid': 'project-timeline', startField: 'debut' },
          },
          {
            type: 'chart',
            props: { 'data-testid': 'project-chart' },
            dataSource: { table: 'projets' },
            chartType: 'bar',
            xAxis: { field: 'titre' },
            yAxis: { field: 'budget' },
          },
        ],
      },
      {
        name: 'dossiers',
        path: '/dossiers',
        meta: fr ? meta('Dossiers', 'Les dossiers clients') : meta('Folders', 'The client folders'),
        components: [
          {
            type: 'tree',
            dataSource: { table: 'dossiers' },
            parentField: 'parent',
            labelField: 'nom',
          },
        ],
      },
      {
        name: 'devis',
        path: '/devis',
        meta: fr ? meta('Devis', 'Les devis en cours') : meta('Quotes', 'The open quotes'),
        components: [
          {
            type: 'table',
            props: { 'data-testid': 'quote-grid' },
            dataSource: { table: 'devis' },
          },
        ],
      },
      {
        name: 'signer-devis',
        path: '/devis/:id/signer',
        meta: fr ? meta('Signer le devis', 'Signature') : meta('Sign the quote', 'Signature'),
        dataSource: { table: 'devis', mode: 'single', param: 'id' },
        components: [
          {
            type: 'signature-pad',
            field: 'signature_client',
            statement: fr
              ? 'J’accepte le devis de $record.montant_ttc pour $record.client.'
              : 'I accept the quote of $record.montant_ttc for $record.client.',
          },
        ],
      },
      {
        name: 'pieces',
        path: '/pieces',
        meta: fr
          ? meta('Pièces', 'Les pièces justificatives')
          : meta('Documents', 'The supporting documents'),
        components: [
          {
            type: 'file-upload',
            props: {
              id: 'pieces-depot',
              'aria-label': fr ? 'Pièces justificatives' : 'Supporting documents',
            },
            accept: '.pdf',
            dropZone: true,
            maxFiles: 3,
            maxFileSize: 10_485_760,
            uploadAction: '/api/buckets/system/files',
          },
          {
            type: 'file-upload',
            props: { id: 'piece-unique', 'aria-label': fr ? 'Bon de commande' : 'Purchase order' },
            accept: '.pdf',
            dropZone: true,
            maxFiles: 1,
            uploadAction: '/api/buckets/system/files',
          },
          {
            type: 'file-upload',
            props: { id: 'piece-simple' },
            accept: '.pdf',
            uploadAction: '/api/buckets/system/files',
          },
        ],
      },
      {
        name: 'organisation',
        path: '/organisation',
        meta: fr
          ? meta('Organisation', 'Qui peut faire quoi')
          : meta('Organisation', 'Who can do what'),
        components: [
          {
            type: 'matrix',
            props: { 'data-testid': 'access-matrix' },
            dataSource: { system: { endpoint: '/api/admin/organisation/graph' } },
            rows: { kinds: ['form'] },
            columns: { kinds: ['role', 'team', 'open'], sortBy: 'level', sortDirection: 'desc' },
            cell: { from: 'edges', kind: 'grant', glyph: 'quadrant', opsField: 'ops' },
            label: fr ? 'Qui peut remplir quel formulaire' : 'Who can fill which form',
          },
          {
            type: 'graph',
            props: { 'data-testid': 'access-map' },
            dataSource: { system: { endpoint: '/api/admin/organisation/graph' } },
            layout: 'layered',
            columns: [{ kinds: ['form'], label: fr ? 'Formulaires' : 'Forms' }],
            label: fr ? 'Les formulaires de l’atelier' : 'The studio’s forms',
          },
        ],
      },
      {
        name: 'assistant',
        path: '/assistant',
        meta: fr
          ? meta('Assistant', 'Poser une question au comptable')
          : meta('Assistant', 'Ask the bookkeeper'),
        components: [{ type: 'ai-chat', agent: 'comptable' }],
      },
    ],
  } as const
}

/** Quote 100 waits for its client's signature; Camille Aubert signed quote 101. */
const QUOTES_SEED = [
  "INSERT INTO devis (id, client, montant_ttc, signature_client) VALUES (100, 'Maison Ferrand', '1 440 €', NULL)",
  `INSERT INTO devis (id, client, montant_ttc, signature_client) VALUES (101, 'Brasserie Aubert', '5 760 €', '{"image":"signatures/devis-101.png","signerName":"Camille Aubert","signedAt":"2026-09-30T14:05:00.000Z","statement":"J’accepte le devis de 5 760 € pour Brasserie Aubert.","method":"typed"}')`,
] as const

/** File the two quotes straight into the database. */
const seedQuotes = async (executeQuery: (statement: string) => Promise<unknown>): Promise<void> => {
  for (const statement of QUOTES_SEED) await executeQuery(statement)
}

/**
 * Hold every `method` request matching `url` until the returned `release` is
 * called, then answer it — and every later one — with a server fault. Lets a
 * spec read the pending state first, then the failed one.
 */
const holdThenFail = async (
  page: Page,
  url: RegExp,
  method: 'GET' | 'POST'
): Promise<() => void> => {
  const gate: { release?: () => void } = {}
  const held = new Promise<void>((resolve) => {
    gate.release = resolve
  })
  await page.route(url, async (route) => {
    if (route.request().method() !== method) return route.continue()
    await held
    return route.fulfill({
      status: 500,
      contentType: 'application/json',
      body: JSON.stringify({ success: false, message: 'Internal server error' }),
    })
  })
  return () => gate.release?.()
}

/** Every read of the folder table. */
const FOLDER_READS = /\/api\/tables\/dossiers\/records/

/** The pad's post to the field's signing route, the one write a signing makes. */
const SIGNATURE_UPLOAD = /\/api\/tables\/[^/]+\/records\/[^/]+\/signatures\//

/** The conversation list of the bookkeeping agent, as the console reads it. */
const CONVERSATION_LIST = /\/api\/admin\/agents\/comptable\/conversations(\?|$)/

/** The console's operator, bootstrapped as the instance admin. */
const CONSOLE_ADMIN = {
  email: 'direction@atelier-lumen.example',
  password: 'Lumen-Console-2026!',
  name: 'Inès Garnier',
} as const

/**
 * The studio as its operator runs it: one bookkeeping agent, and a console the
 * operator reads in English or French by the language saved on her profile.
 */
const consoleApp = {
  name: 'atelier-lumen-console',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  languages: {
    default: 'en',
    supported: [
      { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
      { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
    ],
  },
  tables: [{ id: 1, name: 'devis', fields: [{ id: 1, name: 'client', type: 'single-line-text' }] }],
  agents: [
    {
      name: 'comptable',
      role: 'member',
      systemPrompt: 'Tu réponds aux questions sur les devis de l’Atelier Lumen.',
      tools: { tables: ['devis'], actions: ['record.read'] },
    },
  ],
} as const

/** The SSO secret the sign-in app reads from its environment. */
const SSO_SECRET_KEY = 'LUMEN_SSO_SECRET'

/**
 * Atelier Lumen's sign-in pages, in `lang`: `/connexion` signs in by work
 * email through the studio's identity provider (it owns `atelier-lumen.example`),
 * `/cle` signs in with a passkey.
 */
const signInApp = (lang: Lang, provider: LocalOidcProvider) => {
  const fr = lang === 'fr'
  const pageLang = fr ? 'fr-FR' : 'en-GB'
  return {
    name: `atelier-lumen-sign-in-${lang}`,
    env: [{ key: SSO_SECRET_KEY }],
    languages: {
      default: lang,
      supported: [
        fr
          ? ({ code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' } as const)
          : ({ code: 'en', locale: 'en-GB', label: 'English', direction: 'ltr' } as const),
      ],
    },
    auth: {
      strategies: [{ type: 'emailAndPassword' }],
      passkeys: { rpName: 'Atelier Lumen' },
      sso: [
        {
          id: 'lumen-id',
          type: 'oidc',
          label: fr ? 'Se connecter avec Lumen ID' : 'Sign in with Lumen ID',
          domains: ['atelier-lumen.example'],
          oidc: {
            issuer: provider.issuer,
            clientId: provider.clientId,
            clientSecret: `$env.${SSO_SECRET_KEY}`,
          },
        },
      ],
    },
    pages: [
      {
        name: 'connexion',
        path: '/connexion',
        meta: {
          lang: pageLang,
          title: fr ? 'Connexion' : 'Sign in',
          description: fr ? 'Se connecter à l’atelier' : 'Sign in to the studio',
        },
        components: [
          {
            type: 'form',
            props: { id: 'sso-sign-in' },
            action: { type: 'auth', method: 'login', strategy: 'sso' },
          },
        ],
      },
      {
        name: 'cle',
        path: '/cle',
        meta: {
          lang: pageLang,
          title: fr ? 'Clé d’accès' : 'Passkey',
          description: fr ? 'Se connecter avec une clé d’accès' : 'Sign in with a passkey',
        },
        components: [
          {
            type: 'form',
            props: { id: 'passkey-sign-in' },
            action: { type: 'auth', method: 'login', strategy: 'passkey' },
          },
        ],
      },
    ],
  } as const
}

/** Boot the sign-in app in `lang` against a local identity provider, then close it. */
const withSignInApp = async (
  lang: Lang,
  startServerWithSchema: (
    app: ReturnType<typeof signInApp>,
    options: { readonly env: Readonly<Record<string, string>> }
  ) => Promise<unknown>,
  run: () => Promise<void>
): Promise<void> => {
  const provider = await createLocalOidcProvider()
  try {
    await startServerWithSchema(signInApp(lang, provider), {
      env: { [SSO_SECRET_KEY]: provider.clientSecret },
    })
    await run()
  } finally {
    await provider.close()
  }
}

/**
 * Take away the WebAuthn JSON codecs before the page's scripts run, as an
 * older browser lacks them: the passkey form must then say it cannot be used.
 */
const withoutPasskeyCodecs = async (page: Page): Promise<void> => {
  await page.addInitScript(() => {
    if (typeof PublicKeyCredential === 'undefined') return
    for (const codec of ['parseCreationOptionsFromJSON', 'parseRequestOptionsFromJSON']) {
      Object.defineProperty(PublicKeyCredential, codec, { value: undefined, configurable: true })
    }
  })
}

/** The worksites the controls fixtures file: Ferrand's renovation and Aubert's terrace. */
const WORKSITES_SEED = [
  `INSERT INTO chantiers (id, nom, statut, budget, plan) VALUES (100, 'Rénovation Ferrand', 'en-cours', 18000, '{"name":"plan-rez-de-chaussee.pdf","url":"/uploads/plan-rez-de-chaussee.pdf","size":2048}')`,
  "INSERT INTO chantiers (id, nom, statut, budget) VALUES (101, 'Terrasse Aubert', 'en-cours', 7400)",
] as const

/** File the two worksites straight into the database. */
const seedWorksites = async (
  executeQuery: (statement: string) => Promise<unknown>
): Promise<void> => {
  for (const statement of WORKSITES_SEED) await executeQuery(statement)
}

/**
 * The hosted form's single-user picker is the design system's Select: its
 * closed trigger shows the field's prompt, and the list it opens leads with
 * that prompt as the "no answer" choice. The list loads on demand, so it is
 * read once its options are drawn, then closed again.
 */
const expectUserPickerPrompt = async (page: Page, prompt: string): Promise<void> => {
  const trigger = page.locator('[role="combobox"][data-name="responsable"]')
  await expect(trigger).toHaveText(prompt)
  await expect(trigger).toBeEnabled()
  await trigger.click()
  const listbox = page.getByRole('listbox')
  await expect(listbox.getByRole('option').first()).toBeVisible()
  await expect(listbox.locator('[role="option"][data-value=""]')).toHaveText(prompt)
  await page.keyboard.press('Escape')
  await expect(listbox).toBeHidden()
}

/**
 * Atelier Lumen's worksite desk, in `lang`: the controls that carry their own
 * words, each on the page that would hold it —
 *
 * - `/forms/demande-de-chantier`: a hosted form with a drop zone, a user
 *   picker and a sticky save bar;
 * - `/chantiers/:id/supprimer`: a delete that asks first;
 * - `/chantiers/:id/archiver`: an alert dialog asking for the worksite's name;
 * - `/chantiers/:id/modifier`: an edit form over a worksite that has its plan;
 * - `/carte`: a map of the sites, none filed yet, and the worksites' board;
 * - `/graphiques`: a bar chart and a pie chart, neither titled;
 * - `/planning`: a date picker, a period picker, two panels, a record picker
 *   showing one worksite at a time, and a searchable select, none of them
 *   labelled;
 * - `/affectations`: an editable grid of assignments, linking a worksite and a
 *   crew member;
 * - `/raccourcis`: the studio's own command palette.
 */
const worksitesApp = (lang: Lang) => {
  const fr = lang === 'fr'
  const pageLang = fr ? 'fr-FR' : 'en-GB'
  const meta = (title: string, description: string) => ({ lang: pageLang, title, description })
  return {
    name: `atelier-lumen-worksites-${lang}`,
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    languages: {
      default: lang,
      supported: [
        fr
          ? ({ code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' } as const)
          : ({ code: 'en', locale: 'en-GB', label: 'English', direction: 'ltr' } as const),
      ],
    },
    buckets: [{ name: 'plans' }],
    tables: [
      {
        id: 901,
        name: 'chantiers',
        fields: [
          { id: 1, name: 'nom', type: 'single-line-text', required: true },
          {
            id: 2,
            name: 'statut',
            type: 'single-select',
            options: [{ value: 'a-planifier' }, { value: 'en-cours' }],
          },
          { id: 3, name: 'budget', type: 'integer' },
          { id: 4, name: 'plan', type: 'single-attachment', bucket: 'plans' },
          { id: 5, name: 'responsable', type: 'user' },
        ],
        permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      },
      {
        id: 902,
        name: 'sites',
        fields: [
          { id: 1, name: 'nom', type: 'single-line-text' },
          { id: 2, name: 'position', type: 'geolocation' },
        ],
        permissions: { read: 'all' },
      },
      {
        id: 903,
        name: 'affectations',
        fields: [
          { id: 1, name: 'intitule', type: 'single-line-text', required: true },
          {
            id: 2,
            name: 'chantier',
            type: 'relationship',
            relatedTable: 'chantiers',
            relationType: 'many-to-one',
            displayField: 'nom',
          },
          { id: 3, name: 'equipier', type: 'user' },
        ],
        permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      },
    ],
    forms: [
      {
        id: 1,
        name: 'demande-de-chantier',
        title: fr ? 'Demander un chantier' : 'Request a worksite',
        submitTo: { table: 'chantiers' },
        stickyActions: true,
        fields: [
          { kind: 'table-field', column: 'nom', label: fr ? 'Nom du chantier' : 'Worksite name' },
          {
            kind: 'table-field',
            column: 'plan',
            label: fr ? 'Plan' : 'Plan',
            accept: 'application/pdf',
            dropZone: true,
          },
          {
            kind: 'table-field',
            column: 'responsable',
            label: fr ? 'Responsable' : 'Lead',
          },
        ],
      },
    ],
    pages: [
      {
        name: 'supprimer-chantier',
        path: '/chantiers/:id/supprimer',
        meta: fr
          ? meta('Supprimer le chantier', 'Supprimer un chantier')
          : meta('Delete the worksite', 'Delete a worksite'),
        components: [
          {
            type: 'button',
            props: { id: 'delete-worksite' },
            action: { type: 'crud', operation: 'delete', table: 'chantiers', confirm: true },
            content: fr ? 'Supprimer le chantier' : 'Delete the worksite',
          },
        ],
      },
      {
        name: 'archiver-chantier',
        path: '/chantiers/:id/archiver',
        meta: fr
          ? meta('Archiver le chantier', 'Archiver un chantier')
          : meta('Archive the worksite', 'Archive a worksite'),
        dataSource: { table: 'chantiers', mode: 'single', param: 'id' },
        components: [
          {
            type: 'button',
            props: {
              id: 'open-archive',
              label: fr ? 'Archiver le chantier…' : 'Archive the worksite…',
              interactions: { click: { modal: 'confirm-archive' } },
            },
          },
          {
            type: 'alert-dialog',
            props: {
              id: 'confirm-archive',
              title: fr ? 'Archiver ce chantier ?' : 'Archive this worksite?',
            },
            content: fr
              ? 'Archiver $record.nom ? Il ne sera plus proposé au planning.'
              : 'Archive $record.nom? It will no longer be offered in the schedule.',
            confirmLabel: fr ? 'Archiver' : 'Archive',
            confirmText: '$record.nom',
            action: { type: 'crud', operation: 'delete', table: 'chantiers' },
          },
        ],
      },
      {
        name: 'modifier-chantier',
        path: '/chantiers/:id/modifier',
        meta: fr
          ? meta('Modifier le chantier', 'Modifier un chantier')
          : meta('Edit the worksite', 'Edit a worksite'),
        components: [
          {
            type: 'form',
            dataSource: { table: 'chantiers', mode: 'single', param: 'id' },
            fields: [
              { field: 'nom', label: fr ? 'Nom du chantier' : 'Worksite name' },
              { field: 'plan', label: 'Plan' },
            ],
            action: { type: 'crud', operation: 'update', table: 'chantiers' },
          },
        ],
      },
      {
        name: 'carte',
        path: '/carte',
        meta: fr ? meta('Carte', 'Les sites et les chantiers') : meta('Map', 'Sites and worksites'),
        components: [
          {
            type: 'map',
            props: { 'data-testid': 'site-map' },
            dataSource: { table: 'sites' },
            locationField: 'position',
            labelField: 'nom',
          },
          {
            type: 'kanban',
            props: { 'data-testid': 'worksite-board' },
            dataSource: { table: 'chantiers' },
            kanbanGroupBy: { field: 'statut' },
          },
        ],
      },
      {
        name: 'graphiques',
        path: '/graphiques',
        meta: fr
          ? meta('Graphiques', 'Les budgets des chantiers')
          : meta('Charts', 'The worksites’ budgets'),
        components: [
          {
            type: 'chart',
            props: { 'data-testid': 'budget-bars' },
            dataSource: { table: 'chantiers' },
            chartType: 'bar',
            xAxis: { field: 'nom' },
            yAxis: { field: 'budget' },
          },
          {
            type: 'chart',
            props: { 'data-testid': 'budget-pie' },
            dataSource: { table: 'chantiers' },
            chartType: 'pie',
            xAxis: { field: 'nom' },
            yAxis: { field: 'budget' },
          },
        ],
      },
      {
        name: 'planning',
        path: '/planning',
        meta: fr ? meta('Planning', 'Planifier un chantier') : meta('Schedule', 'Plan a worksite'),
        components: [
          { type: 'date-picker', props: { id: 'start-day' } },
          { type: 'date-range-picker', name: 'periode', props: { 'data-testid': 'period' } },
          {
            type: 'resizable',
            props: { 'data-testid': 'planning-panes' },
            children: [
              { type: 'text', content: fr ? 'Chantiers à planifier' : 'Worksites to plan' },
              { type: 'text', content: fr ? 'Semaine en cours' : 'This week' },
            ],
          },
          {
            type: 'record-picker',
            props: { 'data-testid': 'worksite-picker' },
            dataSource: { table: 'chantiers', displayField: 'nom', pageSize: 1 },
          },
          {
            type: 'combobox',
            props: { id: 'status-choice' },
            options: [
              { value: 'a-planifier', label: fr ? 'À planifier' : 'To plan' },
              { value: 'en-cours', label: fr ? 'En cours' : 'Under way' },
            ],
          },
        ],
      },
      {
        name: 'affectations',
        path: '/affectations',
        meta: fr
          ? meta('Affectations', 'Qui travaille sur quel chantier')
          : meta('Assignments', 'Who works on which worksite'),
        components: [
          {
            type: 'table',
            props: { 'data-testid': 'assignment-grid' },
            dataSource: { table: 'affectations' },
            columns: [
              { field: 'intitule', label: fr ? 'Intitulé' : 'Title', editable: true },
              { field: 'chantier', label: fr ? 'Chantier' : 'Worksite', editable: true },
              { field: 'equipier', label: fr ? 'Équipier' : 'Crew member', editable: true },
            ],
          },
        ],
      },
      {
        name: 'raccourcis',
        path: '/raccourcis',
        meta: fr
          ? meta('Raccourcis', 'Les commandes de l’atelier')
          : meta('Shortcuts', 'The studio’s commands'),
        components: [
          {
            type: 'command',
            props: { id: 'studio-commands' },
            groups: [
              {
                label: fr ? 'Chantiers' : 'Worksites',
                items: [
                  { label: fr ? 'Ouvrir le planning' : 'Open the schedule', href: '/planning' },
                  { label: fr ? 'Ouvrir la carte' : 'Open the map', href: '/carte' },
                ],
              },
            ],
          },
        ],
      },
    ],
  } as const
}

/** Open the ⌘K palette on the current page. */
const openPalette = async (page: Page): Promise<void> => {
  await page.keyboard.press('ControlOrMeta+k')
}

/** The toast the page shows last. */
const lastToast = (page: Page) =>
  page.locator('[data-sonner-toaster] [data-toast] [data-toast-message]').last()

/** The console's operator app, with API keys on. */
const consoleKeysApp = {
  ...consoleApp,
  auth: { strategies: [{ type: 'emailAndPassword' }], apiKeys: true },
} as const

/**
 * The French console's chat speaks to its operator in « tu ».
 *
 * The engine's French chat says « vous »; the console renames each chat word
 * whose register differs under `sovrium.aiChat.<key>`. Most of them are drawn
 * only mid-conversation (a call waiting for approval, a recording that failed
 * to transcribe), so the check reads the words the Welcome page's composer
 * hands its chat island — the same ones it will draw — and requires the « tu »
 * wording, with no « vous » default left among them.
 */
async function expectConsoleChatSaysTu(page: Page): Promise<void> {
  await page.goto('/_admin')
  const chat = page.getByTestId('welcome-composer').locator('[data-island="ai-chat"]')
  await expect(chat).toHaveCount(1)
  const props = JSON.parse(String(await chat.getAttribute('data-island-props'))) as {
    labels: {
      placeholder: string
      awaitingApproval: string
      closed: string
      question: { closed: string }
      composer: { voiceError: string }
    }
  }
  expect(props.labels.awaitingApproval).toBe('En attente de ton accord')
  expect(props.labels.closed).toBe(
    'Plus en attente de décision. Redemande si tu en as encore besoin.'
  )
  expect(props.labels.question.closed).toBe(
    'Cette question est close. Redemande si tu en as encore besoin.'
  )
  expect(props.labels.composer.voiceError).toBe(
    'L’enregistrement n’a pas pu être transcrit. Réessaie.'
  )
  expect(props.labels.placeholder).toBe('Pose une question…')
  expect(JSON.stringify(props.labels)).not.toMatch(/votre accord|Réessayez|Posez une question/)
}

/** Sign the console's operator in and save French on her profile. */
const signInFrenchOperator = async (
  page: Page,
  signIn: (credentials: { email: string; password: string }) => Promise<unknown>
): Promise<void> => {
  await signIn({ email: CONSOLE_ADMIN.email, password: CONSOLE_ADMIN.password })
  await page.goto('/_admin/profile')
  await saveConsoleLanguage(page, 'fr-FR')
}

/** Atelier Lumen's account password, the same on every account these specs sign in. */
const DESK_PASSWORD = 'Lumen-Commandes-2026!'

/**
 * Keep the page's live connection from staying open: each attempt is accepted
 * and closed at once, so the page keeps reconnecting, as on a network that
 * drops long-lived connections.
 */
const dropPageConnection = (page: Page) =>
  page.routeWebSocket(/\/api\/realtime\/connection/, (ws) => ws.close({ code: 4000 }))

/** The orders the desk fixtures file: three clients, three amounts, numbered from 100 so a row the page creates never takes a seeded id. */
const ORDERS_SEED = [
  "INSERT INTO commandes (id, client, montant) VALUES (100, 'Maison Ferrand', 1200)",
  "INSERT INTO commandes (id, client, montant) VALUES (101, 'Brasserie Aubert', 480)",
  "INSERT INTO commandes (id, client, montant) VALUES (102, 'Librairie Colline', 900)",
] as const

/** Seven lines of sales: three large ones and four small ones the donut folds together. */
const SALES_LINES_SEED = [
  "INSERT INTO ventes (id, ligne, montant) VALUES (1, 'Reliure', 5200)",
  "INSERT INTO ventes (id, ligne, montant) VALUES (2, 'Restauration', 3100)",
  "INSERT INTO ventes (id, ligne, montant) VALUES (3, 'Dorure', 1800)",
  "INSERT INTO ventes (id, ligne, montant) VALUES (4, 'Coffrets', 600)",
  "INSERT INTO ventes (id, ligne, montant) VALUES (5, 'Ateliers', 500)",
  "INSERT INTO ventes (id, ligne, montant) VALUES (6, 'Papeterie', 300)",
  "INSERT INTO ventes (id, ligne, montant) VALUES (7, 'Réparations', 200)",
] as const

/** File the orders and the sales lines straight into the database. */
const seedOrderDesk = async (
  executeQuery: (statement: string) => Promise<unknown>
): Promise<void> => {
  for (const statement of [...ORDERS_SEED, ...SALES_LINES_SEED]) await executeQuery(statement)
}

/**
 * Atelier Lumen's order desk, in `lang`: the built-in words of a working day,
 * each on the page that would hold it —
 *
 * - `/commandes`: a live grid of orders, editable, and the button that opens
 *   the CSV import;
 * - `/commandes/:id/fil`: the order's comment thread, on a page that shows
 *   who else is reading it;
 * - `/commandes/:id/notes`: the order's notes, a rich-text field capped at 200
 *   characters, in an edit form;
 * - `/ventes`: a donut of sales by line, capped at three slices and naming no
 *   remainder of its own;
 * - `/assistant`: the desk's assistant, which takes dictation;
 * - `/forms/inscription-atelier`: a workshop sign-up capped at one answer;
 * - `/connexion`, `/double-etape`, `/cles` and `/mot-de-passe-oublie`: the
 *   account forms — the password, its second step with « trust this device »,
 *   a new API key and a forgotten password.
 */
const orderDeskApp = (lang: Lang) => {
  const fr = lang === 'fr'
  const pageLang = fr ? 'fr-FR' : 'en-GB'
  const meta = (title: string, description: string) => ({ lang: pageLang, title, description })
  return {
    name: `atelier-lumen-orders-${lang}`,
    auth: {
      strategies: [{ type: 'emailAndPassword' }],
      twoFactor: { issuer: 'Atelier Lumen' },
      apiKeys: true,
    },
    languages: {
      default: lang,
      supported: [
        fr
          ? ({ code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' } as const)
          : ({ code: 'en', locale: 'en-GB', label: 'English', direction: 'ltr' } as const),
      ],
    },
    agents: [
      {
        name: 'conseiller',
        role: 'member',
        systemPrompt: fr
          ? 'Vous aidez l’atelier à suivre ses commandes.'
          : 'You help the studio follow its orders.',
      },
    ],
    tables: [
      {
        id: 1001,
        name: 'commandes',
        fields: [
          { id: 1, name: 'client', type: 'single-line-text', required: true },
          { id: 2, name: 'montant', type: 'integer' },
          {
            id: 3,
            name: 'etiquettes',
            type: 'multi-select',
            options: [{ value: 'urgent' }, { value: 'cadeau' }],
          },
          {
            id: 4,
            name: 'notes',
            type: 'rich-text',
            maxLength: 200,
            toolbar: [
              'bold',
              'italic',
              'strike',
              'heading',
              'list',
              'ordered-list',
              'code-block',
              'blockquote',
              'link',
              'table',
              'horizontal-rule',
            ],
          },
        ],
        permissions: {
          read: 'all',
          create: 'all',
          update: 'all',
          delete: 'all',
          comment: 'authenticated',
        },
      },
      {
        id: 1002,
        name: 'ventes',
        fields: [
          { id: 1, name: 'ligne', type: 'single-line-text' },
          { id: 2, name: 'montant', type: 'decimal' },
        ],
        permissions: { read: 'all' },
      },
      {
        id: 1003,
        name: 'inscriptions',
        fields: [{ id: 1, name: 'nom', type: 'single-line-text', required: true }],
        permissions: { read: 'all', create: 'all' },
      },
    ],
    forms: [
      {
        id: 1,
        name: 'inscription-atelier',
        title: fr ? 'S’inscrire à l’atelier de dorure' : 'Sign up for the gilding workshop',
        submitTo: { table: 'inscriptions' },
        availability: { maxSubmissions: 1 },
        fields: [{ kind: 'table-field', column: 'nom', label: fr ? 'Votre nom' : 'Your name' }],
      },
    ],
    pages: [
      {
        name: 'commandes',
        path: '/commandes',
        meta: fr ? meta('Commandes', 'Les commandes de l’atelier') : meta('Orders', 'Orders'),
        components: [
          {
            type: 'button',
            props: { id: 'import-orders' },
            content: fr ? 'Importer des commandes' : 'Import orders',
            action: { action: 'openImport', table: 'commandes' },
          },
          {
            type: 'table',
            props: { 'data-testid': 'order-grid' },
            dataSource: { table: 'commandes' },
            columns: [
              { field: 'client', label: 'Client', editable: true },
              { field: 'montant', label: fr ? 'Montant' : 'Amount', editable: true },
              { field: 'etiquettes', label: fr ? 'Étiquettes' : 'Tags', editable: true },
            ],
          },
        ],
      },
      {
        name: 'fil-commande',
        path: '/commandes/:id/fil',
        presence: true,
        meta: fr ? meta('Fil de la commande', 'Les échanges') : meta('Order thread', 'Thread'),
        components: [
          { type: 'text', element: 'h1', content: fr ? 'Fil de la commande' : 'Order thread' },
          {
            type: 'comments',
            props: { table: 'commandes', recordId: '100', limit: 20, sort: 'oldest' },
          },
        ],
      },
      {
        name: 'notes-commande',
        path: '/commandes/:id/notes',
        meta: fr ? meta('Notes de la commande', 'Les notes') : meta('Order notes', 'Notes'),
        components: [
          {
            type: 'form',
            props: { id: 'order-notes' },
            dataSource: { table: 'commandes', mode: 'single', param: 'id' },
            fields: [{ field: 'notes', label: 'Notes' }],
            action: { type: 'crud', operation: 'update', table: 'commandes' },
          },
        ],
      },
      {
        name: 'ventes',
        path: '/ventes',
        meta: fr ? meta('Ventes', 'Les ventes par ligne') : meta('Sales', 'Sales by line'),
        components: [
          {
            type: 'chart',
            props: { 'data-testid': 'sales-donut', 'aria-label': fr ? 'Ventes' : 'Sales' },
            chartType: 'donut',
            dataSource: { table: 'ventes' },
            chartAggregate: { function: 'sum', field: 'montant', groupBy: 'ligne', limit: 3 },
            legend: { visible: true },
          },
        ],
      },
      {
        name: 'assistant',
        path: '/assistant',
        meta: fr ? meta('Assistant', 'Dicter une question') : meta('Assistant', 'Dictate'),
        components: [
          {
            type: 'ai-chat',
            props: { agent: 'conseiller' },
            voiceInput: { mode: 'draft', language: lang },
          },
        ],
      },
      {
        name: 'connexion',
        path: '/connexion',
        meta: fr ? meta('Connexion', 'Se connecter') : meta('Sign in', 'Sign in'),
        components: [
          {
            type: 'form',
            props: { id: 'sign-in' },
            action: {
              type: 'auth',
              method: 'login',
              strategy: 'email',
              onTwoFactor: { navigate: '/double-etape' },
              onSuccess: { navigate: '/commandes' },
            },
          },
        ],
      },
      {
        name: 'double-etape',
        path: '/double-etape',
        meta: fr ? meta('Deuxième étape', 'Votre code') : meta('Second step', 'Your code'),
        components: [
          {
            type: 'form',
            props: { id: 'second-step' },
            action: {
              type: 'auth',
              method: 'verifyTwoFactor',
              factor: 'totp',
              trustDevice: true,
              onSuccess: { navigate: '/commandes' },
            },
          },
        ],
      },
      {
        name: 'cles',
        path: '/cles',
        meta: fr ? meta('Clés d’API', 'Vos clés') : meta('API keys', 'Your keys'),
        components: [
          {
            type: 'form',
            props: { id: 'create-key' },
            action: { type: 'auth', method: 'createApiKey' },
          },
        ],
      },
      {
        name: 'mot-de-passe-oublie',
        path: '/mot-de-passe-oublie',
        meta: fr
          ? meta('Mot de passe oublié', 'Recevoir un lien')
          : meta('Forgot password', 'Get a link'),
        components: [
          {
            type: 'form',
            props: { id: 'forgot-password' },
            action: { type: 'auth', method: 'resetPassword', strategy: 'email' },
          },
        ],
      },
    ],
  } as const
}

/**
 * The English worksite desk and order desk on one instance: their tables,
 * pages and forms do not overlap, so the regression's English half needs one
 * boot for both. The order desk's form takes the next free id.
 */
const englishDesksApp = (() => {
  const worksites = worksitesApp('en')
  const orders = orderDeskApp('en')
  return {
    ...orders,
    name: 'atelier-lumen-desks-en',
    buckets: worksites.buckets,
    tables: [...worksites.tables, ...orders.tables],
    forms: [...worksites.forms, { ...orders.forms[0], id: 2 }],
    pages: [...worksites.pages, ...orders.pages],
  } as const
})()

/** The grid cell of `field` on the `row`-th order. */
const orderCell = (page: Page, row: number, field: string) =>
  page.getByTestId('order-grid').locator('tbody tr').nth(row).locator(`td[data-field="${field}"]`)

/** Drag the cursor cell's fill handle onto `target`. */
const dragFillOnto = async (page: Page, target: ReturnType<typeof orderCell>): Promise<void> => {
  const handle = page.locator('[data-fill-handle]')
  await expect(handle).toBeVisible()
  await handle.hover()
  await page.mouse.down()
  await target.hover()
  await page.mouse.up()
}

/** The CSV the import specs send: two orders, under the table's own column names. */
const ORDERS_CSV = 'client,montant\nAtelier Verdier,640\nMenuiserie Dubois,4860'

/** Turn on two-step for the signed-in account through the API; returns its TOTP secret. */
const enableTwoStepFor = async (page: Page): Promise<string> => {
  const enabled = await page.request.post('/api/auth/two-factor/enable', {
    data: { password: DESK_PASSWORD },
  })
  expect(enabled.status()).toBe(200)
  const { totpURI } = (await enabled.json()) as { totpURI: string }
  const secret = totpURI.match(/secret=([A-Z2-7]+)/)?.[1] ?? ''
  const verified = await page.request.post('/api/auth/two-factor/verify-totp', {
    data: { code: generateSync({ secret }) },
  })
  expect(verified.status()).toBe(200)
  return secret
}

/** Make the page's microphone refuse, as a reader who said no to the browser's prompt. */
const refuseMicrophone = async (page: Page): Promise<void> => {
  await page.addInitScript(() => {
    if (navigator.mediaDevices === undefined) return
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {
      configurable: true,
      value: () => Promise.reject(new DOMException('Permission denied', 'NotAllowedError')),
    })
  })
}

/** Make the page a browser that cannot record at all: no recorder to record with. */
const withoutRecorder = async (page: Page): Promise<void> => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'MediaRecorder', { configurable: true, value: undefined })
  })
}

/**
 * Press the dictation button of the assistant and let go at once. A quiet chat
 * mounts on first use; until then its server-drawn dictation button is disabled
 * and lets the pointer through to the composer row, so the chat is brought live
 * through the harness helper before the press.
 */
const pressToTalk = async (page: Page): Promise<void> => {
  await waitForIslandReady(page, '[data-island="ai-chat"]')
  const mic = page.getByTestId('chat-voice')
  await mic.hover()
  await page.mouse.down()
  await page.mouse.up()
}

test.describe('US-I18N-INTERPRETER-UI-STRINGS-ISLANDS: the filter bar and the data components’ error states follow the page language', () => {
  test(
    'APP-I18N-UI-STRINGS-048: on a French page, the filter bar names its text operators, its value control and its Add a condition button in French',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: the French invoice book, holding three invoices, opened by the admin
      await startServerWithSchema(invoiceBookApp('fr'))
      await createAuthenticatedAdmin()
      await fileInvoices(page)
      await openInvoiceBook(page)

      // WHEN: she opens the condition builder and picks the Client field
      const bar = await pickField(page, 'Ajouter un filtre', 'client')

      // THEN: the four text operators read French
      await expect(bar.locator('[data-filter-operator-option="eq"]')).toHaveText('est')
      await expect(bar.locator('[data-filter-operator-option="neq"]')).toHaveText('n’est pas')
      await expect(bar.locator('[data-filter-operator-option="contains"]')).toHaveText('contient')
      await expect(bar.locator('[data-filter-operator-option="startsWith"]')).toHaveText(
        'commence par'
      )

      // AND: the value control is named after the field in French, and the
      // panel's « Add a condition » reads « Ajouter une condition »
      await bar.locator('[data-filter-operator-select]').last().selectOption('startsWith')
      const value = bar.getByRole('textbox', { name: 'Valeur de Client', exact: true })
      await expect(value).toBeVisible()
      await expect(
        bar.getByRole('button', { name: 'Ajouter une condition', exact: true })
      ).toBeVisible()
      await expect(bar.getByRole('textbox', { name: 'Client value' })).toHaveCount(0)
      await expect(bar.getByRole('button', { name: 'Add a condition', exact: true })).toHaveCount(0)

      // WHEN: she keeps the invoices whose client starts with « Maison »
      await value.fill('Maison')
      await value.press('Enter')

      // THEN: one invoice is left, and its chip reads the operator in French
      await expect(invoiceRows(page)).toHaveCount(1)
      const chip = bar.locator('[data-filter-chip]')
      await expect(chip).toHaveCount(1)
      await expect(chip).toContainText('commence par Maison')
      await expect(chip).not.toContainText('starts with')
    }
  )

  test(
    'APP-I18N-UI-STRINGS-049: on a French page, a number field’s comparisons, the ends of a range and a range chip read French',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: the French invoice book, holding invoices of 120, 480 and 900
      await startServerWithSchema(invoiceBookApp('fr'))
      await createAuthenticatedAdmin()
      await fileInvoices(page)
      await openInvoiceBook(page)

      // WHEN: she opens the condition builder and picks the Montant field
      const bar = await pickField(page, 'Ajouter un filtre', 'montant')

      // THEN: the comparisons read as quantities, in French
      await expect(bar.locator('[data-filter-operator-option="gt"]')).toHaveText('est supérieur à')
      await expect(bar.locator('[data-filter-operator-option="lt"]')).toHaveText('est inférieur à')
      await expect(bar.locator('[data-filter-operator-option="gte"]')).toHaveText('est au moins')
      await expect(bar.locator('[data-filter-operator-option="lte"]')).toHaveText('est au plus')
      await expect(bar.locator('[data-filter-operator-option="between"]')).toHaveText('est entre')
      await expect(bar.getByText('is greater than')).toHaveCount(0)

      // WHEN: she picks « est entre »
      await bar.locator('[data-filter-operator-select]').last().selectOption('between')

      // THEN: the two ends of the range are named « De » and « À »
      const from = bar.getByRole('textbox', { name: 'De', exact: true })
      const to = bar.getByRole('textbox', { name: 'À', exact: true })
      await expect(from).toBeVisible()
      await expect(to).toBeVisible()
      await expect(bar.getByRole('textbox', { name: 'From', exact: true })).toHaveCount(0)
      await expect(bar.getByRole('textbox', { name: 'To', exact: true })).toHaveCount(0)

      // WHEN: she keeps the invoices between 100 and 500
      await from.fill('100')
      await to.fill('500')
      await commitFilterRow(bar)

      // THEN: two invoices are left, and the chip joins the two ends with « et »
      await expect(invoiceRows(page)).toHaveCount(2)
      const chip = bar.locator('[data-filter-chip]')
      await expect(chip).toContainText('Montant')
      await expect(chip).toContainText('est entre 100 et 500')
      await expect(chip).not.toContainText('100 and 500')
    }
  )

  test(
    'APP-I18N-UI-STRINGS-050: on a French page, a date field’s comparisons and a select field’s any-of read French',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: the French invoice book, holding three invoices
      await startServerWithSchema(invoiceBookApp('fr'))
      await createAuthenticatedAdmin()
      await fileInvoices(page)
      await openInvoiceBook(page)

      // WHEN: she opens the condition builder and picks the Échéance field
      const bar = await pickField(page, 'Ajouter un filtre', 'echeance')

      // THEN: the comparisons read as dates, in French
      await expect(bar.locator('[data-filter-operator-option="gt"]')).toHaveText('est après le')
      await expect(bar.locator('[data-filter-operator-option="lt"]')).toHaveText('est avant le')
      await expect(bar.locator('[data-filter-operator-option="gte"]')).toHaveText('est à partir du')
      await expect(bar.locator('[data-filter-operator-option="lte"]')).toHaveText('est jusqu’au')
      await expect(bar.getByText('is on or after')).toHaveCount(0)

      // WHEN: she picks the Statut field instead
      await bar.locator('[data-filter-field-select]').last().selectOption('statut')

      // THEN: the select field offers « est », « n’est pas » and « est l’un de »
      await expect(bar.locator('[data-filter-operator-option="eq"]')).toHaveText('est')
      await expect(bar.locator('[data-filter-operator-option="neq"]')).toHaveText('n’est pas')
      await expect(bar.locator('[data-filter-operator-option="in"]')).toHaveText('est l’un de')
      await expect(bar.getByText('is any of')).toHaveCount(0)
    }
  )

  test(
    'APP-I18N-UI-STRINGS-051: on a French page, a KPI whose read fails says so in French and asks for a refresh in French',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: the French invoice book, and a server that faults on every read of the invoices
      await startServerWithSchema(invoiceBookApp('fr'))
      await createAuthenticatedAdmin()
      await failInvoiceReads(page)

      // WHEN: the admin opens the dashboard and the KPI's read fails
      await page.goto('/tableau')
      const kpi = page.getByTestId('invoice-clients')
      await expect(kpi).toHaveAttribute('data-kpi-state', 'error', { timeout: 15_000 })

      // THEN: the failure and its remedy read French, under the KPI's own label
      const alert = kpi.getByRole('alert')
      await expect(alert).toContainText('Clients facturés')
      await expect(alert).toContainText('Impossible de charger les données de l’indicateur : ')
      await expect(alert).toContainText('Actualisez la page pour réessayer.')
      await expect(alert).not.toContainText('Failed to load')
      await expect(alert).not.toContainText('Refresh the page')
    }
  )

  test(
    'APP-I18N-UI-STRINGS-052: on a French page, the chart, the kanban board, the timeline and the calendar say in French that their read failed',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: the French invoice book, and a server that faults on every read of the invoices
      await startServerWithSchema(invoiceBookApp('fr'))
      await createAuthenticatedAdmin()
      await failInvoiceReads(page)

      // WHEN: the admin opens the dashboard and every component's read fails
      await page.goto('/tableau')

      // THEN: each component names its own failure in French and asks for a refresh in French
      const failures = [
        ['invoice-chart', 'Impossible de charger le graphique.'],
        ['invoice-board', 'Impossible de charger les données du tableau kanban : '],
        ['invoice-timeline', 'Impossible de charger les données de la chronologie : '],
        ['invoice-calendar', 'Impossible de charger les données du calendrier : '],
      ] as const
      for (const [testId, message] of failures) {
        const component = page.getByTestId(testId)
        await expect(component).toContainText(message, { timeout: 15_000 })
        await expect(component).toContainText('Actualisez la page pour réessayer.')
      }

      // AND: no English failure notice reached the French page
      await expect(page.getByText(/Failed to load/)).toHaveCount(0)
      await expect(page.getByText('Refresh the page to try again.')).toHaveCount(0)
    }
  )

  test(
    'APP-I18N-UI-STRINGS-053: on a French page, a KPI, a kanban board and a timeline missing a binding say which one in French',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the French invoice book, whose draft dashboard leaves three bindings out
      await startServerWithSchema(invoiceBookApp('fr'))

      // WHEN: a visitor opens the draft dashboard
      await page.goto('/brouillon')

      // THEN: the KPI with no table names the missing binding, and how to add it, in French
      const kpi = page.getByTestId('draft-kpi')
      await expect(kpi).toContainText('Il manque la liaison dataSource.table à cet indicateur.')
      await expect(kpi).toContainText(
        'Ajoutez-la à ce composant dans la configuration de l’application, puis redéployez.'
      )

      // AND: the kanban board with no grouping names the setting, drawn as code, in French
      const board = page.getByTestId('draft-board')
      await expect(board).toContainText(
        'Il manque la configuration requise kanbanGroupBy.field à ce tableau kanban.'
      )
      await expect(board.locator('code')).toHaveText('kanbanGroupBy.field')

      // AND: the timeline with no start field, in French
      const timeline = page.getByTestId('draft-timeline')
      await expect(timeline).toContainText(
        'Il manque la liaison requise startField à cette chronologie.'
      )
      await expect(timeline.locator('code')).toHaveText('startField')

      // AND: no English configuration notice reached the French page
      await expect(page.getByText(/is missing/)).toHaveCount(0)
      await expect(page.getByText('Add it to this component in your app config')).toHaveCount(0)
    }
  )

  test(
    'APP-I18N-UI-STRINGS-054: an author renames the filter bar’s Add a condition button under sovrium.filterBar.addCondition, and the former Apply word still boots',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: the French invoice book, whose author calls « Add a condition »
      // « Nouvelle condition », and still renames the former commit « Filtrer »
      await startServerWithSchema(
        invoiceBookApp('fr', {
          'sovrium.filterBar.addCondition': 'Nouvelle condition',
          'sovrium.filterBar.apply': 'Filtrer',
        })
      )
      await createAuthenticatedAdmin()
      await fileInvoices(page)
      await openInvoiceBook(page)

      // WHEN: she opens the condition builder and keeps the clients holding « Colline »
      const bar = await pickField(page, 'Ajouter un filtre', 'client')
      await bar.locator('[data-filter-operator-select]').last().selectOption('contains')
      const value = bar.getByRole('textbox', { name: 'Valeur de Client', exact: true })
      await value.fill('Colline')
      await value.press('Enter')
      await expect(invoiceRows(page)).toHaveCount(1)

      // THEN: the panel's add button reads the author's word, not the built-in one
      const add = bar.getByRole('button', { name: 'Nouvelle condition', exact: true })
      await expect(add).toBeVisible()
      await expect(
        bar.getByRole('button', { name: 'Ajouter une condition', exact: true })
      ).toHaveCount(0)

      // AND: it still adds a row under the first
      await add.click()
      await expect(bar.locator('[data-filter-row]')).toHaveCount(2)

      // AND: the former commit's word is accepted and drawn nowhere
      await expect(bar.getByText('Filtrer', { exact: true })).toHaveCount(0)
    }
  )

  test(
    'APP-I18N-UI-STRINGS-055: on an English page, the filter bar, a failed KPI and a missing binding keep their English words',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: the same invoice book in English, holding three invoices
      await startServerWithSchema(invoiceBookApp('en'))
      await createAuthenticatedAdmin()
      await fileInvoices(page)
      await openInvoiceBook(page)

      // WHEN: the admin builds a range condition on the Amount field
      const bar = await pickField(page, 'Add filter', 'montant')

      // THEN: the builder reads the English catalogue, word for word
      await expect(bar.locator('[data-filter-operator-option="gte"]')).toHaveText('is at least')
      await expect(bar.locator('[data-filter-operator-option="between"]')).toHaveText('is between')
      await bar.locator('[data-filter-operator-select]').last().selectOption('between')
      await bar.getByRole('textbox', { name: 'From', exact: true }).fill('100')
      await bar.getByRole('textbox', { name: 'To', exact: true }).fill('500')
      await commitFilterRow(bar)
      await expect(invoiceRows(page)).toHaveCount(2)
      await expect(bar.locator('[data-filter-chip]')).toContainText('is between 100 and 500')

      // AND: the value control of a text field is named after it in English
      await pickField(page, 'Add filter', 'client')
      await bar.locator('[data-filter-operator-select]').last().selectOption('contains')
      await expect(bar.getByRole('textbox', { name: 'Client value', exact: true })).toBeVisible()

      // AND: the draft dashboard names its missing bindings in English
      await page.goto('/brouillon')
      await expect(page.getByTestId('draft-kpi')).toContainText(
        'KPI is missing a dataSource.table binding.'
      )
      await expect(page.getByTestId('draft-kpi')).toContainText(
        'Add it to this component in your app config, then redeploy.'
      )
      await expect(page.getByTestId('draft-board')).toContainText(
        'Kanban board is missing required kanbanGroupBy.field configuration.'
      )

      // AND: a KPI whose read fails says so in English
      await failInvoiceReads(page)
      await page.goto('/tableau')
      const kpi = page.getByTestId('invoice-clients')
      await expect(kpi).toHaveAttribute('data-kpi-state', 'error', { timeout: 15_000 })
      await expect(kpi.getByRole('alert')).toContainText('Failed to load KPI records: ')
      await expect(kpi.getByRole('alert')).toContainText('Refresh the page to try again.')

      // AND: no French word reached the English page
      await expect(page.getByText(/Impossible de charger|Actualisez la page/)).toHaveCount(0)
    }
  )

  test(
    'APP-I18N-UI-STRINGS-056: on a French page, an empty gallery, timeline and chart with no authored message say so in French',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the French studio, whose project table holds no project yet
      await startServerWithSchema(studioApp('fr'))

      // WHEN: a visitor opens the projects page
      await page.goto('/projets')

      // THEN: the gallery's empty state and its guidance line read French
      const gallery = page.getByTestId('project-gallery')
      await expect(gallery.locator('[data-slot="empty-title"]')).toHaveText(
        'Aucun enregistrement pour l’instant.',
        { timeout: 15_000 }
      )
      await expect(gallery.locator('[data-slot="empty-description"]')).toHaveText(
        'Les enregistrements ajoutés à cette table s’afficheront ici.'
      )

      // AND: the timeline's
      const timeline = page.getByTestId('project-timeline').locator('[data-timeline-state="empty"]')
      await expect(timeline).toContainText('Aucun enregistrement sur la frise pour l’instant.')
      await expect(timeline).toContainText(
        'Les enregistrements ayant une valeur dans le champ de date configuré s’afficheront ici.'
      )

      // AND: the chart's
      const chart = page.getByTestId('project-chart').locator('[data-chart-state="empty"]')
      await expect(chart).toContainText('Aucune donnée à afficher pour l’instant.')
      await expect(chart).toContainText(
        'Les enregistrements correspondant à la source de données de ce graphique s’afficheront ici.'
      )

      // AND: no English empty state reached the French page
      await expect(page.getByText(/No records|No data to chart|will appear here/)).toHaveCount(0)
    }
  )

  test(
    'APP-I18N-UI-STRINGS-057: on a French page, a tree names its filter, its loading, its failed read and its empty state in French',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the French studio, its folder tree given no name of its own, and a
      // server whose folder reads are held, then fail
      await startServerWithSchema(studioApp('fr'))
      const release = await holdThenFail(page, FOLDER_READS, 'GET')

      // WHEN: a visitor opens the folders page while the read is pending
      await page.goto('/dossiers')
      await waitForIslandReady(page, '[data-island="tree"]')
      const tree = page.locator('[data-island="tree"]')

      // THEN: the tree says it is loading, in French
      await expect(tree).toContainText('Chargement…')
      await expect(tree).not.toContainText('Loading…')

      // AND: its filter box is named after the tree's French default name, and invites in French
      const filter = tree.getByRole('searchbox', { name: 'Filtrer arborescence', exact: true })
      await expect(filter).toHaveAttribute('placeholder', 'Filtrer')
      await expect(tree.getByRole('searchbox', { name: /^Filter/ })).toHaveCount(0)

      // WHEN: the read fails
      release()

      // THEN: the failure names the tree and asks for a refresh, in French, the
      // tree's default name lower-cased inside the sentence as French writes it
      const failed = tree.getByRole('alert')
      await expect(failed).toContainText('Impossible de charger', { timeout: 15_000 })
      await expect(failed).toContainText('arborescence')
      await expect(failed).not.toContainText('Arborescence')
      await expect(failed).toContainText('Actualisez la page pour réessayer.')

      // WHEN: the server answers again, and the empty folder table is read
      await page.unrouteAll({ behavior: 'ignoreErrors' })
      await page.reload()

      // THEN: the empty state reads French
      await expect(tree).toContainText('Rien à afficher pour l’instant.')
      await expect(page.getByText(/Nothing here yet|could not be loaded/)).toHaveCount(0)
    }
  )

  test(
    'APP-I18N-UI-STRINGS-058: on a French page, the signature pad’s well, controls, pending and failed signing, and a signed reading read French',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the French studio, an unsigned quote and a signed one, and the
      // admin who signs on the client's behalf
      await startServerWithSchema(studioApp('fr'))
      await seedQuotes(executeQuery)
      await createAuthenticatedAdmin()

      // WHEN: she opens the unsigned quote's signing page
      await page.goto('/devis/100/signer')
      await waitForIslandReady(page, '[data-island="signature-pad"]')

      // THEN: the well is named in French, and so are Clear, the typed switch and Sign
      await expect(page.locator('[data-signature-well]')).toHaveAttribute(
        'aria-label',
        'Zone de signature : dessinez votre signature'
      )
      await expect(page.getByRole('button', { name: 'Effacer', exact: true })).toBeVisible()
      await expect(page.getByRole('button', { name: 'Signer', exact: true })).toBeVisible()
      await expect(page.getByRole('button', { name: 'Clear', exact: true })).toHaveCount(0)
      await expect(page.getByRole('button', { name: 'Sign', exact: true })).toHaveCount(0)

      // WHEN: she chooses to type the client's name instead
      await page.getByRole('button', { name: 'Saisir mon nom plutôt', exact: true }).click()

      // THEN: the name field and the switch back read French
      await expect(page.getByRole('button', { name: 'Dessiner plutôt', exact: true })).toBeVisible()
      await page.getByLabel('Nom complet', { exact: true }).fill('Lucie Ferrand')

      // WHEN: she signs while the signing post is held
      const release = await holdThenFail(page, SIGNATURE_UPLOAD, 'POST')
      await page.getByRole('button', { name: 'Signer', exact: true }).click()

      // THEN: the button says the signing is under way, in French
      await expect(
        page.getByRole('button', { name: 'Signature en cours…', exact: true })
      ).toBeVisible()
      await expect(page.getByText('Signing…')).toHaveCount(0)

      // WHEN: the signing post fails
      release()

      // THEN: the failure, and what to do about it, read French
      await expect(
        page.getByText(
          'La signature n’a pas pu être enregistrée. Vérifiez la connexion et signez à nouveau.'
        )
      ).toBeVisible()
      await expect(page.getByText(/could not be saved/)).toHaveCount(0)

      // WHEN: she opens the quote Camille Aubert already signed
      await page.unrouteAll({ behavior: 'ignoreErrors' })
      await page.goto('/devis/101/signer')

      // THEN: the reading names the signer and the day, in French
      await expect(
        page.locator('[data-slot="signature-pad-signed"] [data-slot="item-title"]')
      ).toHaveText('Signé par Camille Aubert le 30 septembre 2026')
      await expect(page.getByText(/Signed by/)).toHaveCount(0)
    }
  )

  test(
    'APP-I18N-UI-STRINGS-059: on a French page, a drop zone’s invitation, limits and refusal, and an unlabelled upload button read French',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the French studio's documents page: a drop zone for up to three
      // PDFs of 10 MB, one for a single purchase order, and a bare upload button
      await startServerWithSchema(studioApp('fr'))

      // WHEN: a visitor opens it
      await page.goto('/pieces')

      // THEN: the drop zone invites, and states its limits, in French
      const zone = page.locator('#pieces-depot [data-slot="empty"]')
      await expect(zone.locator('[data-slot="empty-title"]')).toHaveText('Déposez des fichiers ici')
      const hint = zone.locator('[data-slot="empty-description"]')
      await expect(hint).toContainText('.pdf')
      await expect(hint).toContainText('jusqu’à 3 fichiers')
      await expect(hint).toContainText(/10\s?(MB|Mo) chacun/)
      await expect(hint).not.toContainText(/up to|each/)
      await expect(
        zone.getByRole('button', { name: 'Parcourir les fichiers', exact: true })
      ).toBeVisible()

      // AND: a zone taking one file says so in the singular
      const single = page.locator('#piece-unique [data-slot="empty-description"]')
      await expect(single).toContainText('jusqu’à 1 fichier')
      await expect(single).not.toContainText('1 fichiers')

      // AND: the upload button with no label of its own reads French
      await expect(
        page.locator('#piece-simple').getByRole('button', { name: 'Envoyer un fichier' })
      ).toBeVisible()

      // WHEN: the visitor drops four PDFs on the zone that takes three
      await page.locator('#pieces-depot input[type="file"]').setInputFiles(
        ['devis', 'facture', 'bon-de-livraison', 'avoir'].map((name) => ({
          name: `${name}-0412.pdf`,
          mimeType: 'application/pdf',
          buffer: Buffer.from(`%PDF-1.4 ${name}`),
        }))
      )

      // THEN: the refusal reads French
      await expect(page.locator('#pieces-depot').getByRole('alert')).toHaveText(
        'Trop de fichiers (maximum 3)'
      )
      await expect(page.getByText(/Drop files here|Browse files|Too many files/)).toHaveCount(0)
    }
  )

  test(
    'APP-I18N-UI-STRINGS-060: on a French page, a button field’s run is told in French, completed or unavailable',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the French studio's two quotes, each with a reminder button, and the admin
      await startServerWithSchema(studioApp('fr'))
      await seedQuotes(executeQuery)
      await createAuthenticatedAdmin()
      await page.goto('/devis')
      const toaster = page.locator('[data-sonner-toaster]')

      // WHEN: she sends a reminder for the first quote
      await page.getByRole('button', { name: 'Relancer' }).first().click()

      // THEN: the run is told complete, in French
      await expect(
        toaster.locator('[data-toast][data-variant="success"] [data-toast-message]')
      ).toHaveText('Action terminée.')

      // WHEN: the second quote's reminder is answered as absent (route held to a 404)
      await page.route(/\/buttons\/relancer$/, (route) =>
        route.request().method() === 'POST'
          ? route.fulfill({
              status: 404,
              contentType: 'application/json',
              body: JSON.stringify({ success: false, message: 'Not found' }),
            })
          : route.continue()
      )
      await page.getByRole('button', { name: 'Relancer' }).last().click()

      // THEN: the action is said unavailable on this quote, in French
      await expect(
        toaster.locator('[data-toast][data-variant="error"] [data-toast-message]')
      ).toHaveText('Cette action n’est pas disponible sur cet enregistrement.')
      await expect(toaster).not.toContainText(/Action completed|not available on this record/)
    }
  )

  test(
    'APP-I18N-UI-STRINGS-061: on a French page, a matrix and a graph say in French that they could not be read, or have nothing to show',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: the French studio, whose access matrix and map read the admin graph
      // and admit only forms, of which the studio declares none
      await startServerWithSchema(studioApp('fr'))

      // WHEN: a signed-out visitor opens the organisation page, so the graph read is refused
      await page.goto('/organisation')

      // THEN: each says, in French, that it could not be read
      await expect(page.getByTestId('access-matrix')).toContainText(
        'Impossible de lire cette grille.'
      )
      await expect(page.getByTestId('access-map').locator('[data-graph-degraded]')).toHaveText(
        'Impossible de lire cette carte.'
      )
      await expect(page.getByText(/could not be read/)).toHaveCount(0)

      // WHEN: the admin opens it, and the read succeeds with no form to draw
      await createAuthenticatedAdmin()
      await page.goto('/organisation')

      // THEN: each says, in French, that there is nothing to show
      await expect(page.locator('[data-matrix-empty]')).toHaveText('Rien à afficher.')
      await expect(page.locator('[data-graph-empty]')).toHaveText('Rien à afficher.')
      await expect(page.getByText('Nothing to show.')).toHaveCount(0)
    }
  )

  test(
    'APP-I18N-UI-STRINGS-062: an author renames the chat’s built-in placeholder under sovrium.aiChat.placeholder',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: the French studio's assistant page, its chat declaring no placeholder
      await startServerWithSchema(studioApp('fr'))
      await createAuthenticatedUser()

      // WHEN: a reader opens it
      await page.goto('/assistant')
      await waitForIslandReady(page, '[data-island="ai-chat"]')

      // THEN: the message box shows the built-in French placeholder
      const input = page.locator('[data-component="ai-chat"] [data-testid="chat-input"]')
      await expect(input).toHaveAttribute('placeholder', 'Posez une question…')

      // GIVEN: the same studio, whose author words the placeholder for her clients
      await startServerWithSchema(
        studioApp('fr', { 'sovrium.aiChat.placeholder': 'Votre question sur un devis…' })
      )
      await createAuthenticatedUser()

      // WHEN: the reader opens the page again
      await page.goto('/assistant')
      await waitForIslandReady(page, '[data-island="ai-chat"]')

      // THEN: the message box shows the author's words, not the built-in ones
      await expect(input).toHaveAttribute('placeholder', 'Votre question sur un devis…')
    }
  )

  test(
    'APP-I18N-UI-STRINGS-063: in the French console, the conversation list names its loading, its failed read, its retry and its empty state in French',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: the studio's operator, with French saved on her profile, and a
      // console whose conversation list read is held, then fails
      await startServerWithSchema(consoleApp, { adminBootstrap: CONSOLE_ADMIN })
      await signIn({ email: CONSOLE_ADMIN.email, password: CONSOLE_ADMIN.password })
      await page.goto('/_admin/profile')
      await saveConsoleLanguage(page, 'fr-FR')
      const release = await holdThenFail(page, CONVERSATION_LIST, 'GET')

      // WHEN: she opens the bookkeeping agent's conversations while the read is pending
      await page.goto('/_admin/conversations/comptable')

      // THEN: the list says it is loading, in French
      await expect(
        page.getByRole('status', { name: 'Chargement des conversations', exact: true })
      ).toBeVisible()
      await expect(page.getByRole('status', { name: 'Loading conversations' })).toHaveCount(0)

      // WHEN: the read fails
      release()

      // THEN: the failure, its explanation and its retry read French — the
      // explanation in the console's « tu », which renames the engine's « vous »
      // default under `sovrium.agentConversations.loadFailedBody`
      const failed = page.getByRole('region', { name: 'Échec du chargement', exact: true })
      await expect(failed).toContainText('Impossible de charger les conversations', {
        timeout: 15_000,
      })
      await expect(failed).toContainText('Les conversations n’ont pas pu se charger. Réessaie.')
      await expect(failed).not.toContainText('Réessayez.')
      await expect(page.getByText(/Couldn’t load|could not be loaded/)).toHaveCount(0)

      // WHEN: the server answers again and she retries
      await page.unrouteAll({ behavior: 'ignoreErrors' })
      await failed.getByRole('button', { name: 'Réessayer', exact: true }).click()

      // THEN: the agent has no conversation yet, and the list says so in French
      const empty = page.getByRole('region', {
        name: 'Aucune conversation pour l’instant',
        exact: true,
      })
      await expect(empty).toContainText(
        'Les conversations apparaissent ici dès qu’un utilisateur parle à cet agent.'
      )
      await expect(page.getByText('No conversations yet')).toHaveCount(0)
    }
  )

  test(
    'APP-I18N-UI-STRINGS-064: on an English page, the empty states, the tree, the signature pad, the drop zone, a button’s run and the matrix keep their English words',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the same studio in English, with its two quotes
      await startServerWithSchema(studioApp('en'))
      await seedQuotes(executeQuery)

      // WHEN: a signed-out visitor opens the projects page
      await page.goto('/projets')

      // THEN: the empty states read the English catalogue, word for word
      const gallery = page.getByTestId('project-gallery')
      await expect(gallery.locator('[data-slot="empty-title"]')).toHaveText('No records yet.', {
        timeout: 15_000,
      })
      await expect(gallery.locator('[data-slot="empty-description"]')).toHaveText(
        'Records added to this table will appear here.'
      )
      await expect(page.getByTestId('project-timeline')).toContainText(
        'No records on the timeline yet.'
      )
      await expect(page.getByTestId('project-chart')).toContainText('No data to chart yet.')

      // AND: the tree's filter and empty state
      await page.goto('/dossiers')
      await waitForIslandReady(page, '[data-island="tree"]')
      const tree = page.locator('[data-island="tree"]')
      await expect(
        tree.getByRole('searchbox', { name: 'Filter tree', exact: true })
      ).toHaveAttribute('placeholder', 'Filter')
      await expect(tree).toContainText('Nothing here yet.')

      // AND: the drop zone and the bare upload button
      await page.goto('/pieces')
      const zone = page.locator('#pieces-depot [data-slot="empty"]')
      await expect(zone.locator('[data-slot="empty-title"]')).toHaveText('Drop files here')
      await expect(zone.locator('[data-slot="empty-description"]')).toContainText('up to 3 files')
      await expect(zone.locator('[data-slot="empty-description"]')).toContainText('10 MB each')
      await expect(page.locator('#piece-unique [data-slot="empty-description"]')).toContainText(
        'up to 1 file'
      )
      await expect(zone.getByRole('button', { name: 'Browse files', exact: true })).toBeVisible()
      await expect(
        page.locator('#piece-simple').getByRole('button', { name: 'Upload file' })
      ).toBeVisible()

      // AND: the matrix and the map, refused to a signed-out visitor
      await page.goto('/organisation')
      await expect(page.getByTestId('access-matrix')).toContainText('This grid could not be read.')
      await expect(page.getByTestId('access-map')).toContainText('This map could not be read.')

      // WHEN: the admin signs the unsigned quote's page open, and reads the signed one
      await createAuthenticatedAdmin()
      await page.goto('/devis/100/signer')
      await waitForIslandReady(page, '[data-island="signature-pad"]')

      // THEN: the pad keeps its English words
      await expect(page.locator('[data-signature-well]')).toHaveAttribute(
        'aria-label',
        'Signing well: draw your signature'
      )
      await expect(page.getByRole('button', { name: 'Clear', exact: true })).toBeVisible()
      await expect(
        page.getByRole('button', { name: 'Type your name instead', exact: true })
      ).toBeVisible()
      await expect(page.getByRole('button', { name: 'Sign', exact: true })).toBeVisible()
      await page.goto('/devis/101/signer')
      await expect(
        page.locator('[data-slot="signature-pad-signed"] [data-slot="item-title"]')
      ).toHaveText('Signed by Camille Aubert on 30 September 2026')

      // AND: a reminder's run is told complete in English
      await page.goto('/devis')
      await page.getByRole('button', { name: 'Send a reminder' }).first().click()
      await expect(
        page.locator(
          '[data-sonner-toaster] [data-toast][data-variant="success"] [data-toast-message]'
        )
      ).toHaveText('Action completed.')

      // AND: no French word reached the English pages
      await expect(page.getByText(/Action terminée|Signé par|Rien à afficher/)).toHaveCount(0)
    }
  )

  test(
    'APP-I18N-UI-STRINGS-065: on a French page, a passkey form in a browser that cannot use passkeys and the SSO form say so in French',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ page, startServerWithSchema }) => {
      await withSignInApp('fr', startServerWithSchema, async () => {
        // GIVEN: the French sign-in pages, read in a browser without the WebAuthn JSON codecs
        await withoutPasskeyCodecs(page)

        // WHEN: a visitor presses the passkey button
        await page.goto('/cle')
        await waitForIslandReady(page, '[data-island="auth-form"]')
        await page
          .getByRole('button', { name: 'Se connecter avec une clé d’accès', exact: true })
          .click()

        // THEN: the form says, in French, that this browser cannot use passkeys
        const passkey = page.locator('#passkey-sign-in')
        await expect(passkey.getByRole('alert')).toHaveText(
          'Ce navigateur ne prend pas en charge les clés d’accès.'
        )
        await expect(passkey).not.toContainText('cannot use passkeys')

        // WHEN: she opens the SSO page
        await page.goto('/connexion')
        await waitForIslandReady(page, '[data-island="auth-form"]')
        const sso = page.locator('#sso-sign-in')

        // THEN: the work-email field and its button read French
        const email = sso.getByRole('textbox', { name: 'E-mail professionnel', exact: true })
        await expect(email).toBeVisible()
        await expect(sso.getByRole('textbox', { name: 'Work email' })).toHaveCount(0)
        await expect(sso.getByRole('button', { name: 'Continue', exact: true })).toHaveCount(0)

        // WHEN: she enters an address on a domain no provider owns
        await email.fill('lea.martin@exemple.test')
        await sso.getByRole('button', { name: 'Continuer', exact: true }).click()

        // THEN: the refusal names the domain, in French
        await expect(sso.getByRole('alert')).toHaveText(
          'Aucun fournisseur de connexion n’est configuré pour exemple.test.'
        )
        await expect(sso).not.toContainText('No sign-in provider')
      })
    }
  )

  test(
    'APP-I18N-UI-STRINGS-066: on a French hosted form, the drop zone, the user picker and the sticky save bar read French',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the French worksite desk and its worksite request form
      await startServerWithSchema(worksitesApp('fr'))

      // WHEN: a visitor opens the form
      await page.goto('/forms/demande-de-chantier')

      // THEN: the drop zone invites in French
      await expect(page.locator('[data-form-dropzone="plan"]')).toHaveText(
        'Déposez des fichiers ici ou cliquez pour parcourir'
      )

      // AND: the user picker prompts in French
      await expectUserPickerPrompt(page, 'Choisissez un utilisateur…')

      // AND: the save bar has nothing to save, in French, and offers to discard in French
      const changes = page.locator('[data-form-changes]')
      await expect(changes).toHaveText('Aucune modification non enregistrée')
      const discard = page.locator('[data-form-discard]')
      await expect(discard).toHaveText('Annuler les modifications')

      // WHEN: she names the worksite
      await page.getByLabel('Nom du chantier').fill('Rénovation Ferrand')

      // THEN: the bar counts one change, in French
      await expect(changes).toHaveText('1 modification non enregistrée')
      await expect(
        page.getByText(/Drop files here|Select a user|unsaved change|^Discard$/)
      ).toHaveCount(0)
    }
  )

  test(
    'APP-I18N-UI-STRINGS-067: on a French page, a delete that asks first, the deleted record and an attachment already uploaded read French',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: the French worksite desk, holding two worksites, and a signed-in member
      await startServerWithSchema(worksitesApp('fr'))
      await seedWorksites(executeQuery)
      await createAuthenticatedUser()

      // WHEN: she presses the Terrasse Aubert's delete button
      await page.goto('/chantiers/101/supprimer')
      await waitForIslandReady(page)
      const control = page.locator('#delete-worksite').first()
      await control.getByRole('button', { name: 'Supprimer le chantier', exact: true }).click()

      // THEN: the confirmation asks in French, and its two buttons read French
      await expect(control).toContainText('Voulez-vous vraiment continuer ?')
      await expect(
        control.getByRole('button', { name: 'Confirmer : Supprimer le chantier', exact: true })
      ).toBeVisible()
      await expect(control.getByRole('button', { name: 'Annuler', exact: true })).toBeVisible()
      await expect(control).not.toContainText('Are you sure?')
      await expect(control.getByRole('button', { name: /^Confirm |^Cancel$/ })).toHaveCount(0)

      // WHEN: she confirms
      await control
        .getByRole('button', { name: 'Confirmer : Supprimer le chantier', exact: true })
        .click()

      // THEN: the record is said deleted, in French
      await expect(control).toContainText('Cet enregistrement a été supprimé.')
      await expect(control).not.toContainText('This record has been deleted.')

      // WHEN: she opens the edit form of the Rénovation Ferrand, whose plan is already uploaded
      await page.goto('/chantiers/100/modifier')
      await expect(page.getByText('plan-rez-de-chaussee.pdf')).toBeVisible()

      // THEN: the upload is said complete, in French
      await expect(page.getByTestId('upload-progress')).toHaveText('Envoi terminé')
    }
  )

  test(
    'APP-I18N-UI-STRINGS-068: on a French page, an empty map, its zoom controls and an empty kanban column read French',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the French worksite desk, with no site filed and both worksites under way
      await startServerWithSchema(worksitesApp('fr'))
      await seedWorksites(executeQuery)

      // WHEN: a visitor opens the map page
      await page.goto('/carte')
      const map = page.getByTestId('site-map')

      // THEN: the map says it has no place to show and no tiles, in French
      await expect(map).toContainText('Aucun lieu à afficher.', { timeout: 15_000 })
      await expect(map).toContainText('Aucun fond de carte configuré')
      await expect(map).not.toContainText('No locations to show.')
      await expect(map).not.toContainText('No map tiles configured')

      // AND: its zoom controls are named in French
      await expect(map.getByRole('button', { name: 'Zoom avant', exact: true })).toBeVisible()
      await expect(map.getByRole('button', { name: 'Zoom arrière', exact: true })).toBeVisible()
      await expect(map.getByRole('button', { name: /^Zoom (in|out)$/ })).toHaveCount(0)

      // AND: the board's column with no worksite says so in French
      const empty = page
        .getByTestId('worksite-board')
        .locator('[data-column="a-planifier"] [data-slot="kanban-column-empty"]')
      await expect(empty).toHaveText('Aucun enregistrement')
    }
  )

  test(
    'APP-I18N-UI-STRINGS-117: a kanban column’s count is named in the language of the page, one record or several',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the French worksite desk, with two worksites under way and one to plan
      await startServerWithSchema(worksitesApp('fr'))
      await seedWorksites(executeQuery)
      await executeQuery(
        "INSERT INTO chantiers (id, nom, statut, budget) VALUES (102, 'Verrière Colline', 'a-planifier', 5200)"
      )
      const board = page.getByTestId('worksite-board')
      const countOf = (column: string) =>
        board.locator(`[data-column="${column}"] [data-slot="badge"]`)

      // WHEN: a visitor opens the board
      await page.goto('/carte')

      // THEN: what a screen reader is given for each count is in French, one record or several
      await expect(countOf('en-cours')).toHaveAttribute('aria-label', '2 enregistrements', {
        timeout: 15_000,
      })
      await expect(countOf('a-planifier')).toHaveAttribute('aria-label', '1 enregistrement')
      await expect(board.locator('[aria-label*="records"]')).toHaveCount(0)
    }
  )

  test(
    'APP-I18N-UI-STRINGS-069: on a French page, the ⌘K palette is named, searched, grouped and answered in French',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the French worksite desk, its charts page served with the built-in palette
      await startServerWithSchema(worksitesApp('fr'))
      await seedWorksites(executeQuery)
      await page.goto('/graphiques')

      // WHEN: a visitor presses ⌘K
      await openPalette(page)

      // THEN: the palette is named in French, and its search field invites in French
      const palette = page.getByRole('dialog', { name: 'Palette de commandes', exact: true })
      await expect(palette).toBeVisible()
      await expect(palette.getByRole('combobox')).toHaveAttribute('placeholder', 'Rechercher…')
      await expect(page.getByRole('dialog', { name: 'Command palette' })).toHaveCount(0)

      // AND: its own actions are grouped and worded in French
      await expect(palette.getByText('Actions rapides', { exact: true })).toBeVisible()
      const toggle = palette.getByRole('option', { name: 'Basculer le mode sombre', exact: true })
      await expect(toggle).toBeVisible()
      await expect(palette.getByText(/Quick actions|Toggle dark mode/)).toHaveCount(0)

      // WHEN: she chooses to switch to dark mode
      await toggle.click()

      // THEN: the toast says so in French
      await expect(lastToast(page)).toHaveText('Mode sombre activé')

      // WHEN: she opens the studio's own palette, and types a command it does not hold
      await page.goto('/raccourcis')
      await openPalette(page)
      const commands = page.getByRole('combobox')
      await expect(commands).toHaveAttribute('placeholder', 'Saisissez une commande ou recherchez…')
      await commands.fill('facturer')

      // THEN: the palette says there is no result, in French
      await expect(page.getByText('Aucun résultat.', { exact: true })).toBeVisible()
      await expect(page.getByText('No results found.')).toHaveCount(0)
    }
  )

  test(
    'APP-I18N-UI-STRINGS-070: on a French page, a date picker and a period picker with no label are named in French, closed and open',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the French worksite desk's planning page
      await startServerWithSchema(worksitesApp('fr'))
      await page.goto('/planning')

      // THEN: the date picker's trigger reads French, once it can be pressed
      const day = page.getByRole('button', { name: 'Choisir une date', exact: true })
      await expect(day).toBeEnabled({ timeout: 15_000 })
      await expect(page.getByRole('button', { name: 'Pick a date' })).toHaveCount(0)

      // WHEN: she opens it
      await day.click()

      // THEN: its calendar panel is named in French
      await expect(page.getByRole('dialog', { name: 'Choisir la date', exact: true })).toBeVisible()
      await expect(page.getByRole('dialog', { name: 'Choose date' })).toHaveCount(0)
      await page.keyboard.press('Escape')

      // AND: the period picker's trigger reads French
      const period = page.getByTestId('period')
      const trigger = period.getByRole('button', { name: 'Choisir une période', exact: true })
      await expect(trigger).toBeVisible()
      await expect(period).not.toContainText('Pick a period')

      // WHEN: she opens it
      await trigger.click()

      // THEN: its panel is named in French
      await expect(
        page.getByRole('dialog', { name: 'Choisir la période', exact: true })
      ).toBeVisible()
      await expect(page.getByRole('dialog', { name: 'Choose a period' })).toHaveCount(0)
    }
  )

  test(
    'APP-I18N-UI-STRINGS-071: on a French page, the typed confirmation, the two panels, the record picker and a searchable select name themselves in French',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the French worksite desk, holding two worksites
      await startServerWithSchema(worksitesApp('fr'))
      await seedWorksites(executeQuery)

      // WHEN: a visitor opens the archive dialog of the Rénovation Ferrand
      await page.goto('/chantiers/100/archiver')
      await page.locator('#open-archive').click()
      const dialog = page.getByRole('alertdialog')

      // THEN: the field asks for the worksite's name in French
      await expect(
        dialog.getByRole('textbox', {
          name: 'Pour confirmer, saisissez « Rénovation Ferrand »',
          exact: true,
        })
      ).toBeVisible()
      await expect(dialog).not.toContainText('To confirm, type')
      await page.keyboard.press('Escape')

      // WHEN: she opens the planning page
      await page.goto('/planning')

      // THEN: the two panels and their handle are named in French
      const panes = page.getByTestId('planning-panes')
      await expect(panes).toHaveAttribute('aria-label', 'Panneaux')
      await expect(
        panes.getByRole('separator', { name: 'Redimensionner les panneaux', exact: true })
      ).toBeVisible()
      await expect(panes.getByRole('separator', { name: 'Resize panels' })).toHaveCount(0)

      // AND: the record picker's search is named in French
      await waitForIslandReady(page, '[data-island="record-picker"]')
      await expect(
        page
          .getByTestId('worksite-picker')
          .getByRole('combobox', { name: 'Rechercher des enregistrements', exact: true })
      ).toBeVisible()
      await expect(page.getByRole('combobox', { name: 'Search records' })).toHaveCount(0)

      // AND: the searchable select with no label opens and prompts in French
      const choice = page.locator('#status-choice')
      await expect(
        choice.getByRole('button', { name: 'Ouvrir les options', exact: true })
      ).toBeVisible()
      await expect(choice.getByRole('combobox')).toHaveAttribute('placeholder', 'Choisir…')
      await expect(choice.getByRole('button', { name: 'Open options' })).toHaveCount(0)
    }
  )

  test(
    'APP-I18N-UI-STRINGS-072: on a French page, a chart with no title is named in French by what it draws',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the French worksite desk, its two worksites budgeted
      await startServerWithSchema(worksitesApp('fr'))
      await seedWorksites(executeQuery)

      // WHEN: a visitor opens the charts page
      await page.goto('/graphiques')
      await waitForIslandReady(page, '[data-testid="budget-bars"]')
      await waitForIslandReady(page, '[data-testid="budget-pie"]')

      // THEN: the bar chart and the pie chart are named in French
      await expect(
        page
          .getByTestId('budget-bars')
          .getByRole('img', { name: 'Graphique en barres', exact: true })
      ).toBeVisible()
      await expect(
        page
          .getByTestId('budget-pie')
          .getByRole('img', { name: 'Graphique en secteurs', exact: true })
      ).toBeVisible()
      await expect(page.getByRole('img', { name: /^(Bar|Pie) chart$/ })).toHaveCount(0)
    }
  )

  test(
    'APP-I18N-UI-STRINGS-073: in the French console, the API-key manager’s list, empty state and create dialog read French',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: the studio's operator, with French saved on her profile and no key yet
      await startServerWithSchema(consoleKeysApp, { adminBootstrap: CONSOLE_ADMIN })
      await signInFrenchOperator(page, signIn)

      // WHEN: she opens the API-keys page
      await page.goto('/_admin/api-keys')

      // THEN: the empty state and the create button read French — in the
      // console's « tu », which renames the engine's « vous » default under
      // `sovrium.apiKeys.empty` in its own translations
      await expect(page.getByText('Tu n’as encore aucune clé d’API.')).toBeVisible()
      await expect(page.getByText('Vous n’avez encore aucune clé d’API.')).toHaveCount(0)
      const create = page.getByRole('button', { name: 'Créer une clé', exact: true })
      await expect(create).toBeVisible()
      await expect(page.getByText('You have no API keys yet.')).toHaveCount(0)
      await expect(page.getByRole('button', { name: 'Create key' })).toHaveCount(0)

      // WHEN: she opens the create dialog
      await create.click()

      // THEN: the dialog is titled and committed in French
      const dialog = page.getByRole('dialog', { name: 'Créer une clé d’API', exact: true })
      await expect(dialog).toBeVisible()
      await expect(
        dialog.getByRole('button', { name: 'Générer la clé', exact: true })
      ).toBeVisible()
      await expect(dialog.getByRole('button', { name: 'Generate key' })).toHaveCount(0)
    }
  )

  test(
    'APP-I18N-UI-STRINGS-074: in the French console, the conversations page’s search reads French, the page offers no composer in either language, and the Welcome page’s chat speaks « tu »',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: the studio's operator, with French saved on her profile
      await startServerWithSchema(consoleApp, { adminBootstrap: CONSOLE_ADMIN })
      await signInFrenchOperator(page, signIn)

      // WHEN: she opens the bookkeeping agent's conversations
      await page.goto('/_admin/conversations/comptable')

      // THEN: the list's search box is named and invites in French
      const search = page.getByRole('searchbox', {
        name: 'Rechercher des conversations',
        exact: true,
      })
      await expect(search).toHaveAttribute('placeholder', 'Rechercher…')
      await expect(page.getByRole('searchbox', { name: 'Search conversations' })).toHaveCount(0)

      // AND: the viewer reads users' threads and starts none of its own, so no
      // composer is offered, in French or in English
      await expect(page.getByRole('button', { name: 'Nouvelle conversation' })).toHaveCount(0)
      await expect(page.getByRole('button', { name: 'New conversation' })).toHaveCount(0)
      await expect(page.getByRole('textbox', { name: 'Écrire à l’agent' })).toHaveCount(0)
      await expect(page.getByRole('textbox', { name: 'Message the agent' })).toHaveCount(0)

      // WHEN: she opens the Welcome page, where the console does offer its chat
      // THEN: the chat's words are the console's « tu », not the engine's « vous »
      await expectConsoleChatSaysTu(page)
    }
  )

  test(
    'APP-I18N-UI-STRINGS-075: on an English page, the passkey form, the hosted form, the delete prompt, the map, the palette, the pickers and an untitled chart keep their English words',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the English sign-in pages, read in a browser that cannot use passkeys
      await withSignInApp('en', startServerWithSchema, async () => {
        await withoutPasskeyCodecs(page)

        // WHEN: a visitor presses the passkey button, then tries an unroutable work email
        await page.goto('/cle')
        await waitForIslandReady(page, '[data-island="auth-form"]')
        await page.getByRole('button', { name: 'Sign in with a passkey', exact: true }).click()

        // THEN: the passkey refusal and the SSO field keep their English words
        await expect(page.locator('#passkey-sign-in').getByRole('alert')).toHaveText(
          'This browser cannot use passkeys.'
        )
        await page.goto('/connexion')
        await waitForIslandReady(page, '[data-island="auth-form"]')
        await page.getByRole('textbox', { name: 'Work email', exact: true }).fill('lea@example.org')
        await page.getByRole('button', { name: 'Continue', exact: true }).click()
        await expect(page.locator('#sso-sign-in').getByRole('alert')).toHaveText(
          'No sign-in provider is set up for example.org.'
        )
      })

      // GIVEN: the English worksite desk, holding two worksites
      await startServerWithSchema(worksitesApp('en'), { freshDatabase: true })
      await seedWorksites(executeQuery)

      // WHEN: the visitor opens its hosted form
      await page.goto('/forms/demande-de-chantier')

      // THEN: the hosted form keeps its English words
      await expect(page.locator('[data-form-dropzone="plan"]')).toHaveText(
        'Drop files here or click to browse'
      )
      await expectUserPickerPrompt(page, 'Select a user...')
      await expect(page.locator('[data-form-changes]')).toHaveText('No unsaved changes')
      await expect(page.locator('[data-form-discard]')).toHaveText('Discard')

      // AND: the delete prompt keeps its English words
      await page.goto('/chantiers/101/supprimer')
      await waitForIslandReady(page)
      const control = page.locator('#delete-worksite').first()
      await control.getByRole('button', { name: 'Delete the worksite', exact: true }).click()
      await expect(control).toContainText('Are you sure?')
      await expect(
        control.getByRole('button', { name: 'Confirm Delete the worksite', exact: true })
      ).toBeVisible()
      await expect(control.getByRole('button', { name: 'Cancel', exact: true })).toBeVisible()

      // AND: the map and the empty column keep their English words
      await page.goto('/carte')
      const map = page.getByTestId('site-map')
      await expect(map).toContainText('No locations to show.', { timeout: 15_000 })
      await expect(map).toContainText('No map tiles configured')
      await expect(map.getByRole('button', { name: 'Zoom in', exact: true })).toBeVisible()
      await expect(
        page
          .getByTestId('worksite-board')
          .locator('[data-column="a-planifier"] [data-slot="kanban-column-empty"]')
      ).toHaveText('No records')

      // AND: the untitled charts and the palette keep their English words
      await page.goto('/graphiques')
      await expect(page.getByRole('img', { name: 'Bar chart', exact: true })).toBeVisible({
        timeout: 15_000,
      })
      await expect(page.getByRole('img', { name: 'Pie chart', exact: true })).toBeVisible()
      await openPalette(page)
      const palette = page.getByRole('dialog', { name: 'Command palette', exact: true })
      await expect(palette.getByRole('combobox')).toHaveAttribute('placeholder', 'Search…')
      await expect(
        palette.getByRole('option', { name: 'Toggle dark mode', exact: true })
      ).toBeVisible()

      // AND: the pickers keep their English names
      await page.goto('/planning')
      await expect(page.getByRole('button', { name: 'Pick a date', exact: true })).toBeEnabled({
        timeout: 15_000,
      })
      await expect(
        page.getByTestId('period').getByRole('button', { name: 'Pick a period', exact: true })
      ).toBeVisible()
      await expect(page.getByTestId('planning-panes')).toHaveAttribute('aria-label', 'Split pane')
      await expect(
        page.locator('#status-choice').getByRole('button', { name: 'Open options', exact: true })
      ).toBeVisible()

      // AND: no French word reached the English pages
      await expect(
        page.getByText(/Choisir une date|Panneaux|Ouvrir les options|Aucun lieu/)
      ).toHaveCount(0)
    }
  )

  test(
    'APP-I18N-UI-STRINGS-076: on a French page, the pickers say in French that they are searching and that nothing matched',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the French worksite desk, holding two worksites, whose record
      // search is held in flight until the spec lets it go
      await startServerWithSchema(worksitesApp('fr'))
      await seedWorksites(executeQuery)
      const held: Array<() => Promise<void>> = []
      await page.route('**/api/tables/chantiers/records**', (route) => {
        held.push(() => route.continue())
      })

      // WHEN: a visitor searches the record picker for a worksite that does not exist
      await page.goto('/planning')
      await waitForIslandReady(page, '[data-island="record-picker"]')
      const picker = page.getByTestId('worksite-picker')
      await picker
        .getByRole('combobox', { name: 'Rechercher des enregistrements', exact: true })
        .fill('Véranda Morel')

      // THEN: while the search runs, the picker says so in French
      await expect(picker).toContainText('Recherche…')
      await expect(picker).not.toContainText('Searching…')

      // WHEN: the search lands and matches nothing
      await page.unroute('**/api/tables/chantiers/records**')
      for (const release of held) await release()

      // THEN: the picker says nothing matched, in French
      await expect(picker).toContainText('Aucun enregistrement correspondant')
      await expect(picker).not.toContainText('No matching records')

      // WHEN: she types a status the searchable select does not offer
      const choice = page.locator('#status-choice')
      await choice.getByRole('combobox').fill('Terminé')

      // THEN: the select says it found nothing, in French
      await expect(page.locator('[data-slot="combobox-empty"]')).toHaveText('Aucun résultat')
      await expect(page.getByText('No results', { exact: true })).toHaveCount(0)
    }
  )

  test(
    'APP-I18N-UI-STRINGS-077: on a French page, the grid’s live-updates notice, its fill handle, a refused fill and a cell editor read French',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: the French order desk, holding three orders, and Léa, its clerk,
      // signed in on a network that keeps dropping the page's live connection
      await startServerWithSchema(orderDeskApp('fr'))
      await seedOrderDesk(executeQuery)
      await createAuthenticatedUser({
        email: 'lea@atelier-lumen.example',
        password: DESK_PASSWORD,
        name: 'Léa Ferrand',
      })
      await dropPageConnection(page)

      // WHEN: she opens the orders
      await page.goto('/commandes')
      await waitForIslandReady(page, '[data-island="table"]')

      // THEN: the grid, which can no longer follow live changes, says so in French
      await expect(
        page.getByText(
          'Les mises à jour en direct sont interrompues — reconnexion en cours. Cette vue peut ne pas afficher les dernières modifications.'
        )
      ).toBeVisible()
      await expect(page.getByText(/Live updates are disconnected/)).toHaveCount(0)

      // WHEN: she places the cursor on the first order's client
      await orderCell(page, 0, 'client').click()

      // THEN: the fill handle invites the drag in French
      await expect(page.locator('[data-fill-handle]')).toHaveAttribute(
        'title',
        'Faire glisser pour remplir'
      )

      // WHEN: she drags the client's name into the amount column
      await dragFillOnto(page, orderCell(page, 0, 'montant'))

      // THEN: the refusal names the column and what it takes, in French, and
      // its dismiss button reads French
      const refusal = page.locator('[data-fill-refusal]')
      await expect(refusal).toContainText(
        'Montant attend un nombre — cette colonne n’a pas été modifiée.'
      )
      await expect(refusal.getByRole('button', { name: 'Fermer', exact: true })).toBeVisible()
      await expect(refusal).not.toContainText('takes a number')
      await expect(refusal).not.toContainText('left unchanged')

      // WHEN: she dismisses it and opens the tags of the first order
      await refusal.getByRole('button', { name: 'Fermer', exact: true }).click()
      await expect(refusal).toHaveCount(0)
      await orderCell(page, 0, 'etiquettes').dblclick()

      // THEN: the editor is named in French
      await expect(page.getByRole('group', { name: /^Modifier / })).toHaveCount(1)
      await expect(page.getByRole('group', { name: /^Edit / })).toHaveCount(0)
    }
  )

  test(
    'APP-I18N-UI-STRINGS-079: on a French page, the CSV import reads French from its drop zone to its result',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: the French order desk, holding three orders
      await startServerWithSchema(orderDeskApp('fr'))
      await seedOrderDesk(executeQuery)
      // AND: Léa, the desk’s clerk, signed in
      await createAuthenticatedUser({
        email: 'lea@atelier-lumen.example',
        password: DESK_PASSWORD,
        name: 'Léa Ferrand',
      })

      // WHEN: a visitor opens the import and picks a file of two orders
      await page.goto('/commandes')
      await waitForIslandReady(page, '[data-island="table"]')
      await page.getByRole('button', { name: 'Importer des commandes', exact: true }).click()
      const dialog = page.getByRole('dialog')

      // THEN: the dialog and its drop zone read French
      await expect(dialog.locator('[data-slot="dialog-title"]')).toHaveText('Importer un CSV')
      await expect(dialog).toContainText('Glisser-déposer un fichier CSV ici')
      await expect(dialog).not.toContainText('Drag and drop')
      const chooser = page.waitForEvent('filechooser')
      await dialog.getByText('Parcourir les fichiers', { exact: true }).click()
      await (
        await chooser
      ).setFiles({ name: 'commandes.csv', mimeType: 'text/csv', buffer: Buffer.from(ORDERS_CSV) })

      // WHEN: she moves on from the preview
      await dialog.getByRole('button', { name: 'Suivant', exact: true }).click()

      // THEN: the mapping step reads French
      await expect(dialog.getByRole('table', { name: 'Correspondance des colonnes' })).toBeVisible()
      await expect(dialog).not.toContainText('Column mapping')

      // WHEN: she moves on to the check
      await dialog.getByRole('button', { name: 'Suivant', exact: true }).click()

      // THEN: the question and its three answers read French
      await expect(
        dialog.getByRole('group', { name: 'Si une ligne est déjà dans l’application', exact: true })
      ).toBeVisible()
      for (const choice of [
        'Garder ce qui est dans l’application',
        'Prendre ce qui est dans le fichier',
        'Ajouter la ligne quand même',
      ]) {
        await expect(dialog.getByRole('radio', { name: choice, exact: true })).toBeVisible()
      }
      await expect(dialog.getByRole('button', { name: 'Annuler', exact: true })).toBeVisible()

      // WHEN: she chooses to add every row, and imports
      await dialog.getByRole('radio', { name: 'Ajouter la ligne quand même', exact: true }).check()
      await dialog.getByRole('button', { name: 'Importer', exact: true }).click()

      // THEN: the result counts the two orders in French and the dialog closes with « Terminé »
      await expect(dialog).toContainText('2 enregistrements importés')
      await expect(dialog.getByRole('button', { name: 'Terminé', exact: true })).toBeVisible()
      await expect(dialog).not.toContainText('records imported')
      await expect(dialog.getByRole('button', { name: /^(Next|Import|Cancel|Done)$/ })).toHaveCount(
        0
      )
    }
  )

  test(
    'APP-I18N-UI-STRINGS-080: on a French hosted form, a refusal the server sends is shown in French, and the API keeps its English message',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ page, request, startServerWithSchema }) => {
      // GIVEN: the French order desk, whose workshop sign-up takes one answer,
      // and that answer already given
      await startServerWithSchema(orderDeskApp('fr'))
      const first = await request.post('/api/forms/inscription-atelier/submissions', {
        data: { nom: 'Léa Ferrand' },
      })
      expect(first.status()).toBe(201)

      // WHEN: a second visitor signs up on the page
      await page.goto('/forms/inscription-atelier')
      await page.getByLabel('Votre nom').fill('Paul Aubert')
      await page.locator('form button[type="submit"]').click()

      // THEN: the refusal reads French
      await expect(
        page.getByText('Ce formulaire a atteint son nombre maximal de réponses.')
      ).toBeVisible()
      await expect(page.getByText('This form has reached its submission limit')).toHaveCount(0)

      // AND: a program posting to the form still reads the English contract,
      // its machine slug and its message unchanged
      const refused = await request.post('/api/forms/inscription-atelier/submissions', {
        data: { nom: 'Claire Martin' },
      })
      expect(refused.status()).toBe(403)
      const body = (await refused.json()) as { error: string; message: string }
      expect(body.error).toBe('submission limit reached')
      expect(body.message).toBe('This form has reached its submission limit')
    }
  )

  test(
    'APP-I18N-UI-STRINGS-081: on a French page, the account forms read French: the second step, a new API key and a forgotten password',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ page, startServerWithSchema, signUp }) => {
      // GIVEN: the French order desk and Inès, whose account has two-step on
      await startServerWithSchema(orderDeskApp('fr'))
      await signUp({
        email: 'ines@atelier-lumen.example',
        password: DESK_PASSWORD,
        name: 'Inès Garnier',
      })

      // WHEN: she creates an API key on the keys page
      await page.goto('/cles')
      await waitForIslandReady(page, '[data-island="auth-form"]')
      const keyForm = page.locator('#create-key')
      await keyForm.getByLabel('Nom', { exact: true }).fill('Export comptable')
      await keyForm.getByRole('button', { name: 'Créer la clé', exact: true }).click()

      // THEN: the key is revealed once, with its warning, its confirmation and Done in French
      await expect(page.getByTestId('api-key-secret')).toBeVisible()
      await expect(
        page.getByText('Copiez cette clé maintenant — elle ne sera plus affichée.')
      ).toBeVisible()
      await expect(
        page.getByRole('checkbox', { name: 'J’ai copié cette clé', exact: true })
      ).toBeVisible()
      await expect(page.getByRole('button', { name: 'Terminé', exact: true })).toBeVisible()
      await expect(page.getByText(/it will not be shown again|I have copied this key/)).toHaveCount(
        0
      )

      // WHEN: she turns two-step on, signs out and signs in again with her password
      await enableTwoStepFor(page)
      await page.request.post('/api/auth/sign-out')
      await page.context().clearCookies()
      await page.goto('/connexion')
      const signInForm = page.locator('#sign-in')
      await signInForm.getByLabel('E-mail').fill('ines@atelier-lumen.example')
      await signInForm.getByLabel('Mot de passe', { exact: true }).fill(DESK_PASSWORD)
      await signInForm.getByRole('button', { name: 'Se connecter', exact: true }).click()

      // THEN: the second step asks for her code and offers to trust the device, in French
      await expect(page).toHaveURL(/\/double-etape$/)
      const secondStep = page.locator('#second-step')
      await expect(
        secondStep.getByRole('textbox', { name: 'Code de vérification', exact: true })
      ).toBeVisible()
      await expect(
        secondStep.getByRole('checkbox', { name: 'Faire confiance à cet appareil', exact: true })
      ).toBeVisible()
      await expect(secondStep.getByRole('button', { name: 'Vérifier', exact: true })).toBeVisible()
      await expect(secondStep.getByText(/Trust this device|Verification code/)).toHaveCount(0)

      // WHEN: a visitor asks for a new password
      await page.context().clearCookies()
      await page.goto('/mot-de-passe-oublie')
      const forgot = page.locator('#forgot-password')
      await forgot.getByLabel('E-mail').fill('ines@atelier-lumen.example')
      await forgot.locator('button[type="submit"]').click()

      // THEN: she is told to check her email, in French
      await expect(page.locator('[data-success]')).toHaveText(
        'Vérifiez vos e-mails — un lien de réinitialisation vous a été envoyé'
      )
      await expect(page.getByText(/Check your email/)).toHaveCount(0)
    }
  )

  test(
    'APP-I18N-UI-STRINGS-082: on a French page, the comment thread’s own controls and the readers of the page are named in French',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ page, request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: the French order desk, and Léa, signed in, who commented the first order
      await startServerWithSchema(orderDeskApp('fr'))
      await seedOrderDesk(executeQuery)
      await createAuthenticatedUser({
        email: 'lea@atelier-lumen.example',
        password: DESK_PASSWORD,
        name: 'Léa Ferrand',
      })
      await request.post('/api/tables/commandes/records/100/comments', {
        data: { content: 'Le client veut une dorure à chaud.' },
      })

      // WHEN: she opens the order's thread
      await page.goto('/commandes/100/fil')
      await expect(page.getByText('Le client veut une dorure à chaud.')).toBeVisible()

      // THEN: the readers of the page are named in French
      await expect(page.getByTestId('presence-indicator')).toHaveAttribute(
        'aria-label',
        'Personnes consultant cette page'
      )

      // AND: her comment offers to edit and delete it, in French
      await expect(page.getByRole('button', { name: 'Modifier', exact: true })).toBeVisible()
      await expect(page.getByRole('button', { name: 'Supprimer', exact: true })).toBeVisible()
      await expect(page.getByRole('button', { name: /^(Edit|Delete)$/ })).toHaveCount(0)

      // WHEN: she edits it
      await page.getByRole('button', { name: 'Modifier', exact: true }).click()

      // THEN: the edit box and its two buttons read French
      await expect(
        page.getByRole('textbox', { name: 'Modifier le commentaire', exact: true })
      ).toBeVisible()
      await expect(page.getByRole('button', { name: 'Enregistrer', exact: true })).toBeVisible()
      await page.getByRole('button', { name: 'Annuler', exact: true }).click()

      // WHEN: she asks to delete it
      await page.getByRole('button', { name: 'Supprimer', exact: true }).click()

      // THEN: the question names her and is asked in French
      const confirm = page.getByRole('alertdialog', {
        name: 'Supprimer le commentaire',
        exact: true,
      })
      await expect(confirm).toContainText(
        'Voulez-vous vraiment supprimer ce commentaire de Léa Ferrand ?'
      )
      await expect(confirm.getByRole('button', { name: 'Confirmer', exact: true })).toBeVisible()
      await expect(confirm.getByRole('button', { name: 'Annuler', exact: true })).toBeVisible()
      await expect(confirm).not.toContainText('Are you sure')
    }
  )

  test(
    'APP-I18N-UI-STRINGS-083: on a French page, the rich-text toolbar names its tools in French',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the French order desk, holding three orders
      await startServerWithSchema(orderDeskApp('fr'))
      await seedOrderDesk(executeQuery)

      // WHEN: a visitor opens the first order's notes
      await page.goto('/commandes/100/notes')
      const field = page.locator('[data-rich-text-field="notes"]')
      await expect(field.locator('.ProseMirror')).toBeVisible()

      // THEN: every toolbar button is named in French
      for (const name of [
        'Gras',
        'Italique',
        'Barré',
        'Titre',
        'Liste à puces',
        'Liste numérotée',
        'Bloc de code',
        'Citation',
        'Lien',
        'Insérer un tableau',
        'Ligne horizontale',
      ]) {
        await expect(field.getByRole('button', { name, exact: true })).toBeVisible()
      }
      await expect(field.getByRole('button', { name: /^(Bold|Italic|Heading|Link)$/ })).toHaveCount(
        0
      )
    }
  )

  test(
    'APP-I18N-UI-STRINGS-084: on a French page, the dictation button is named in French and says in French why it cannot record',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, ai }) => {
      // GIVEN: the French order desk with a speech endpoint, a signed-in
      // member, and a browser whose microphone she refused
      await startServerWithSchema(orderDeskApp('fr'), { env: ai.getSpeechEnv(), mode: 'spawn' })
      await createAuthenticatedUser({
        email: 'claire@atelier-lumen.example',
        password: DESK_PASSWORD,
        name: 'Claire Martin',
      })
      await refuseMicrophone(page)

      // WHEN: she opens the assistant
      await page.goto('/assistant')
      const chat = page.locator('[data-component="ai-chat"]')

      // THEN: the dictation button is named in French
      await expect(
        chat.getByRole('button', { name: 'Maintenir pour parler', exact: true })
      ).toBeVisible()
      await expect(chat.getByRole('button', { name: 'Hold to talk' })).toHaveCount(0)

      // WHEN: she presses it
      await pressToTalk(page)

      // THEN: the refusal reads French
      await expect(page.getByTestId('chat-voice-error')).toHaveText(
        'L’accès au micro a été refusé.'
      )

      // WHEN: she opens it again in a browser that cannot record at all
      await withoutRecorder(page)
      await page.reload()
      await pressToTalk(page)

      // THEN: that refusal reads French too
      await expect(page.getByTestId('chat-voice-error')).toHaveText(
        'Ce navigateur ne peut pas enregistrer depuis un micro.'
      )
    }
  )

  test(
    'APP-I18N-UI-STRINGS-085: on a French page, a chart that folds its smallest categories names the remainder « Autres »',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the French order desk, with seven lines of sales and a donut capped at three
      await startServerWithSchema(orderDeskApp('fr'))
      await seedOrderDesk(executeQuery)

      // WHEN: a visitor opens the sales page
      await page.goto('/ventes')

      // THEN: the legend lists the three largest lines, then « Autres »
      const legend = page.getByTestId('sales-donut').getByRole('list')
      await expect(legend.getByRole('listitem')).toHaveText([
        /Reliure/,
        /Restauration/,
        /Dorure/,
        /Autres/,
      ])
      await expect(legend).not.toContainText('Other')
    }
  )

  test(
    'APP-I18N-UI-STRINGS-086: on an English page, the grid, the CSV import, the folded chart, the toolbar, the comments and a new API key keep their English words',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser, request }) => {
      // GIVEN: the English order desk, holding three orders and seven lines of sales
      await startServerWithSchema(orderDeskApp('en'))
      await seedOrderDesk(executeQuery)
      // AND: Léa, the desk’s clerk, signed in
      await createAuthenticatedUser({
        email: 'lea@atelier-lumen.example',
        password: DESK_PASSWORD,
        name: 'Léa Ferrand',
      })

      // WHEN: a visitor drags a client's name into the amount column
      await page.goto('/commandes')
      await waitForIslandReady(page, '[data-island="table"]')
      await orderCell(page, 0, 'client').click()
      await expect(page.locator('[data-fill-handle]')).toHaveAttribute('title', 'Drag to fill')
      await dragFillOnto(page, orderCell(page, 0, 'montant'))

      // THEN: the refusal keeps its English words
      const refusal = page.locator('[data-fill-refusal]')
      await expect(refusal).toContainText('Amount takes a number — that column was left unchanged.')
      await refusal.getByRole('button', { name: 'Dismiss', exact: true }).click()

      // WHEN: she opens the CSV import
      await page.getByRole('button', { name: 'Import orders', exact: true }).click()
      const dialog = page.getByRole('dialog')

      // THEN: the import keeps its English words
      await expect(dialog.locator('[data-slot="dialog-title"]')).toHaveText('Import CSV')
      await expect(dialog).toContainText('Drag and drop a CSV file here')
      await expect(dialog.getByText('Browse file', { exact: true })).toBeVisible()
      await page.keyboard.press('Escape')

      // AND: the folded chart names its remainder « Other »
      await page.goto('/ventes')
      await expect(
        page.getByTestId('sales-donut').getByRole('list').getByRole('listitem').last()
      ).toHaveText(/Other/)

      // AND: the toolbar keeps its English names
      await page.goto('/commandes/100/notes')
      const field = page.locator('[data-rich-text-field="notes"]')
      await expect(field.getByRole('button', { name: 'Bold', exact: true })).toBeVisible()
      await expect(field.getByRole('button', { name: 'Bullet list', exact: true })).toBeVisible()

      // AND: a commenter's own controls keep their English words
      await request.post('/api/tables/commandes/records/100/comments', {
        data: { content: 'The client wants hot-foil gilding.' },
      })
      await page.goto('/commandes/100/fil')
      await expect(page.getByTestId('presence-indicator')).toHaveAttribute(
        'aria-label',
        'Users viewing this page'
      )
      await expect(page.getByRole('button', { name: 'Edit', exact: true })).toBeVisible()
      await expect(page.getByRole('button', { name: 'Delete', exact: true })).toBeVisible()

      // AND: a new API key keeps its English warning
      await page.goto('/cles')
      await waitForIslandReady(page, '[data-island="auth-form"]')
      await page
        .locator('#create-key')
        .getByLabel('Name', { exact: true })
        .fill('Accounting export')
      await page.locator('#create-key').getByRole('button', { name: 'Create key' }).click()
      await expect(page.getByText('Copy this key now — it will not be shown again.')).toBeVisible()
      await expect(page.getByRole('checkbox', { name: 'I have copied this key' })).toBeVisible()

      // AND: no French word reached the English pages
      await expect(
        page.getByText(/Faire glisser|Importer un fichier|Autres|Copiez cette clé|Modifier/)
      ).toHaveCount(0)
    }
  )

  test(
    'APP-I18N-UI-STRINGS-087: on a French page, the grid’s new row invites a choice in French and refuses an empty required column in French',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: the French order desk, holding three orders
      await startServerWithSchema(orderDeskApp('fr'))
      await seedOrderDesk(executeQuery)
      // AND: Léa, the desk’s clerk, signed in
      await createAuthenticatedUser({
        email: 'lea@atelier-lumen.example',
        password: DESK_PASSWORD,
        name: 'Léa Ferrand',
      })

      // WHEN: she opens the orders and starts a new row
      await page.goto('/commandes')
      await waitForIslandReady(page, '[data-island="table"]')
      await page.getByRole('button', { name: '+ Nouvelle ligne', exact: true }).click()
      const newRow = page.locator('tr[data-add-row-open="true"]')

      // THEN: the tags, chosen from a list, invite the choice in French
      await expect(newRow.locator('td[data-field="etiquettes"]')).toContainText(
        'Choisir étiquettes…'
      )
      await expect(newRow).not.toContainText('Pick ')

      // WHEN: she types an amount and commits the row without naming the client
      const amount = newRow.getByRole('spinbutton', { name: 'Montant', exact: true })
      await amount.fill('320')
      await amount.press('Enter')

      // THEN: the row stays open and names the missing column in French
      await expect(newRow.getByRole('alert')).toHaveText('Le champ Client est obligatoire')
      await expect(newRow).not.toContainText('is required')
    }
  )

  test(
    'APP-I18N-UI-STRINGS-088: on a French page, the grid’s link picker and person picker name their search in French',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: the French worksite desk, two worksites filed and one assignment
      // on the terrace
      await startServerWithSchema(worksitesApp('fr'))
      await seedWorksites(executeQuery)
      await executeQuery(
        "INSERT INTO affectations (id, intitule, chantier) VALUES (100, 'Pose du dallage', 101)"
      )
      await createAuthenticatedUser({
        email: 'ines@atelier-lumen.example',
        password: DESK_PASSWORD,
        name: 'Inès Garnier',
      })

      // WHEN: she opens the assignments and the worksite of the first one
      await page.goto('/affectations')
      await waitForIslandReady(page, '[data-island="table"]')
      await page.locator('td[data-field="chantier"]').first().dblclick()

      // THEN: the search is named after the linked table and invites a search
      // by its display column, in French
      const linkSearch = page.getByRole('combobox', {
        name: 'Rechercher dans chantiers',
        exact: true,
      })
      await expect(linkSearch).toHaveAttribute('placeholder', 'Rechercher par nom')
      await expect(page.getByRole('combobox', { name: 'Search chantiers' })).toHaveCount(0)

      // WHEN: she closes it and opens the crew member of the same assignment
      await page.keyboard.press('Escape')
      await page.locator('td[data-field="equipier"]').first().dblclick()

      // THEN: the person search reads French
      const personSearch = page.getByRole('combobox', {
        name: 'Rechercher des personnes',
        exact: true,
      })
      await expect(personSearch).toHaveAttribute('placeholder', 'Rechercher par nom')
      await expect(page.getByRole('combobox', { name: 'Search people' })).toHaveCount(0)
    }
  )

  test(
    'APP-I18N-UI-STRINGS-089: on a French page, a record picker offers the rest of its list and counts what it shows in French',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the French worksite desk, two worksites filed, its record picker
      // showing one worksite at a time
      await startServerWithSchema(worksitesApp('fr'))
      await seedWorksites(executeQuery)

      // WHEN: a visitor opens the picker without searching
      await page.goto('/planning')
      await waitForIslandReady(page, '[data-island="record-picker"]')
      const picker = page.getByTestId('worksite-picker')
      await picker.click()

      // THEN: one worksite is offered, and the picker offers the other in French
      await expect(page.getByRole('option')).toHaveCount(1)
      const more = picker.getByRole('button', { name: 'Afficher 1 de plus', exact: true })
      await expect(more).toBeVisible()
      await expect(picker).not.toContainText(/Load \d+ more/)

      // WHEN: she asks for it
      await more.click()

      // THEN: both worksites are offered, and the count reads French
      await expect(page.getByRole('option')).toHaveCount(2)
      await expect(picker).toContainText('2 sur 2')
      await expect(picker).not.toContainText('2 of 2')
    }
  )

  test(
    'APP-I18N-UI-STRINGS-090: on a French page, the rich-text slash menu offers its blocks in French and notes past the cap are refused in French',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: the French order desk, holding three orders, its notes capped at
      // 200 characters
      await startServerWithSchema(orderDeskApp('fr'))
      await seedOrderDesk(executeQuery)
      // AND: Léa, the desk’s clerk, signed in
      await createAuthenticatedUser({
        email: 'lea@atelier-lumen.example',
        password: DESK_PASSWORD,
        name: 'Léa Ferrand',
      })

      // WHEN: she opens the first order's notes and types a slash
      await page.goto('/commandes/100/notes')
      const field = page.locator('[data-rich-text-field="notes"]')
      const editor = field.locator('.ProseMirror').first()
      await editor.click()
      await page.keyboard.type('/')

      // THEN: the menu offers the toolbar's blocks in French
      const items = page.locator('[data-slash-menu] [data-slash-menu-item]')
      await expect(items).toHaveText([
        'Titre',
        'Liste à puces',
        'Liste numérotée',
        'Citation',
        'Bloc de code',
        'Ligne horizontale',
        'Tableau',
      ])

      // WHEN: she narrows the menu by typing the start of a French word
      await page.keyboard.type('tit')

      // THEN: the French word is what it matches
      await expect(items).toHaveText(['Titre'])

      // WHEN: notes longer than the cap reach the editor
      await editor.evaluate((element, oversize: string) => {
        element.innerHTML = `<p>${oversize}</p>`
        element.dispatchEvent(new Event('input', { bubbles: true }))
      }, 'Dorure à la feuille d’or sur reliure cuir. '.repeat(6))

      // THEN: the editor says so in French
      await expect(field.locator('[data-form-error="notes"]').first()).toHaveText(
        'Le contenu dépasse la limite de 200 caractères'
      )
      await expect(field).not.toContainText('Content exceeds')
    }
  )

  test(
    'APP-I18N-UI-STRINGS-091: a French chat addresses its reader as « vous »: « Posez une question… », and a host with no AI provider asks to « Définissez AI_PROVIDER »',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: the French studio's assistant page, its chat declaring no placeholder
      await startServerWithSchema(studioApp('fr'))
      await createAuthenticatedUser()

      // WHEN: a reader opens it
      await page.goto('/assistant')
      await waitForIslandReady(page, '[data-island="ai-chat"]')

      // THEN: the message box asks her, with « vous », to ask a question
      const chat = page.locator('[data-component="ai-chat"]')
      await expect(chat.locator('[data-testid="chat-input"]')).toHaveAttribute(
        'placeholder',
        'Posez une question…'
      )

      // GIVEN: the same studio on a host where no AI provider is set, spawned
      // because the provider is read once at boot
      await startServerWithSchema(studioApp('fr'), {
        env: { AI_PROVIDER: '' },
        mode: 'spawn',
        freshDatabase: true,
      })
      await createAuthenticatedUser()

      // WHEN: the reader opens the assistant page again
      await page.goto('/assistant')

      // THEN: the notice tells her what to set, with « vous »
      await expect(chat.getByRole('status')).toHaveText(
        'Le chat IA n’est pas configuré ici. Définissez AI_PROVIDER, et AI_API_KEY pour un fournisseur hébergé, pour l’activer.'
      )
      await expect(chat).not.toContainText('Définis AI_PROVIDER')
    }
  )

  test(
    'APP-I18N-UI-STRINGS-092: on an English page, the new row, the grid’s pickers, the paged record picker and the slash menu keep their English words',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: the English order desk, holding three orders, and Léa signed in
      await startServerWithSchema(orderDeskApp('en'))
      await seedOrderDesk(executeQuery)
      await createAuthenticatedUser({
        email: 'lea@atelier-lumen.example',
        password: DESK_PASSWORD,
        name: 'Léa Ferrand',
      })

      // WHEN: she starts a new order row and commits it without a client
      await page.goto('/commandes')
      await waitForIslandReady(page, '[data-island="table"]')
      await page.getByRole('button', { name: '+ New row', exact: true }).click()
      const newRow = page.locator('tr[data-add-row-open="true"]')
      await expect(newRow.locator('td[data-field="etiquettes"]')).toContainText('Pick tags…')
      const amount = newRow.getByRole('spinbutton', { name: 'Amount', exact: true })
      await amount.fill('320')
      await amount.press('Enter')

      // THEN: the row refuses in English
      await expect(newRow.getByRole('alert')).toHaveText('Client is required')

      // WHEN: she types a slash in the first order's notes, then oversized notes arrive
      await page.goto('/commandes/100/notes')
      const field = page.locator('[data-rich-text-field="notes"]')
      const editor = field.locator('.ProseMirror').first()
      await editor.click()
      await page.keyboard.type('/')

      // THEN: the menu and the over-limit line read English
      await expect(page.locator('[data-slash-menu] [data-slash-menu-item]')).toHaveText([
        'Heading',
        'Bullet list',
        'Ordered list',
        'Blockquote',
        'Code block',
        'Horizontal rule',
        'Table',
      ])
      await editor.evaluate((element, oversize: string) => {
        element.innerHTML = `<p>${oversize}</p>`
        element.dispatchEvent(new Event('input', { bubbles: true }))
      }, 'Gold leaf gilding on a leather binding. '.repeat(6))
      await expect(field.locator('[data-form-error="notes"]').first()).toHaveText(
        'Content exceeds maximum of 200 characters'
      )

      // GIVEN: the English worksite desk, two worksites and one assignment filed
      await startServerWithSchema(worksitesApp('en'), { freshDatabase: true })
      await seedWorksites(executeQuery)
      await executeQuery(
        "INSERT INTO affectations (id, intitule, chantier) VALUES (100, 'Paving the terrace', 101)"
      )
      await createAuthenticatedUser({
        email: 'ines@atelier-lumen.example',
        password: DESK_PASSWORD,
        name: 'Inès Garnier',
      })

      // WHEN: she opens an assignment's worksite, then its crew member
      await page.goto('/affectations')
      await waitForIslandReady(page, '[data-island="table"]')
      await page.locator('td[data-field="chantier"]').first().dblclick()

      // THEN: both searches read English
      await expect(
        page.getByRole('combobox', { name: 'Search chantiers', exact: true })
      ).toHaveAttribute('placeholder', 'Search by nom')
      await page.keyboard.press('Escape')
      await page.locator('td[data-field="equipier"]').first().dblclick()
      await expect(
        page.getByRole('combobox', { name: 'Search people', exact: true })
      ).toHaveAttribute('placeholder', 'Search by name')
      await page.keyboard.press('Escape')

      // WHEN: she pages through the schedule's record picker
      await page.goto('/planning')
      await waitForIslandReady(page, '[data-island="record-picker"]')
      const picker = page.getByTestId('worksite-picker')
      await picker.click()
      await picker.getByRole('button', { name: 'Load 1 more', exact: true }).click()

      // THEN: its count reads English, and no French word reached the pages
      await expect(picker).toContainText('2 of 2')
      await expect(page.getByText(/Afficher|sur 2|Rechercher|Choisir/)).toHaveCount(0)
    }
  )

  test(
    'APP-I18N-UI-STRINGS-REGRESSION-10: the filter bar, the data components’ states and the controls that carry their own words follow the page language, French and English',
    { tag: ['@regression', '@domain:internationalization'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      executeQuery,
      signIn,
      signUp,
      ai,
    }) => {
      await test.step('APP-I18N-UI-STRINGS-054: boot the French invoice book with the author’s words', async () => {
        await startServerWithSchema(
          invoiceBookApp('fr', {
            'sovrium.filterBar.addCondition': 'Nouvelle condition',
            'sovrium.filterBar.apply': 'Filtrer',
          })
        )
        await createAuthenticatedAdmin()
        await fileInvoices(page)
        await openInvoiceBook(page)
      })

      await test.step('APP-I18N-UI-STRINGS-048: the text operators and the value control read French', async () => {
        const bar = await pickField(page, 'Ajouter un filtre', 'client')
        await expect(bar.locator('[data-filter-operator-option="neq"]')).toHaveText('n’est pas')
        await expect(bar.locator('[data-filter-operator-option="startsWith"]')).toHaveText(
          'commence par'
        )
        await bar.locator('[data-filter-operator-select]').last().selectOption('startsWith')
        await bar.getByRole('textbox', { name: 'Valeur de Client', exact: true }).fill('Maison')
        // APP-I18N-UI-STRINGS-054: the author's word replaces « Ajouter une condition »,
        // and the former commit's word is drawn nowhere
        await expect(
          bar.getByRole('button', { name: 'Nouvelle condition', exact: true })
        ).toBeVisible()
        await expect(bar.getByText('Filtrer', { exact: true })).toHaveCount(0)
        await commitFilterRow(bar)
        await expect(invoiceRows(page)).toHaveCount(1)
        await expect(bar.locator('[data-filter-chip]')).toContainText('commence par Maison')
        await bar.getByRole('button', { name: 'Retirer le filtre Client' }).click()
        await expect(invoiceRows(page)).toHaveCount(3)
      })

      await test.step('APP-I18N-UI-STRINGS-049: a number range reads French, ends and chip', async () => {
        const bar = await pickField(page, 'Ajouter un filtre', 'montant')
        await expect(bar.locator('[data-filter-operator-option="gt"]')).toHaveText(
          'est supérieur à'
        )
        await bar.locator('[data-filter-operator-select]').last().selectOption('between')
        await bar.getByRole('textbox', { name: 'De', exact: true }).fill('100')
        await bar.getByRole('textbox', { name: 'À', exact: true }).fill('500')
        await commitFilterRow(bar)
        await expect(invoiceRows(page)).toHaveCount(2)
        await expect(bar.locator('[data-filter-chip]')).toContainText('est entre 100 et 500')
      })

      await test.step('APP-I18N-UI-STRINGS-050: a date field’s comparisons and a select’s any-of read French', async () => {
        // The range chip of the step before is still a row above: read the new row alone
        const row = await pickFilterField(page.getByTestId('invoice-filters'), 'echeance')
        await expect(row.locator('[data-filter-operator-option="gte"]')).toHaveText(
          'est à partir du'
        )
        await row.locator('[data-filter-field-select]').selectOption('statut')
        await expect(row.locator('[data-filter-operator-option="in"]')).toHaveText('est l’un de')
      })

      await test.step('APP-I18N-UI-STRINGS-053: the draft dashboard names its missing bindings in French', async () => {
        await page.goto('/brouillon')
        await expect(page.getByTestId('draft-kpi')).toContainText(
          'Il manque la liaison dataSource.table à cet indicateur.'
        )
        await expect(page.getByTestId('draft-board')).toContainText(
          'Il manque la configuration requise kanbanGroupBy.field à ce tableau kanban.'
        )
        await expect(page.getByTestId('draft-timeline')).toContainText(
          'Il manque la liaison requise startField à cette chronologie.'
        )
        await expect(page.getByText(/is missing/)).toHaveCount(0)
      })

      await test.step('APP-I18N-UI-STRINGS-051: a KPI whose read fails says so in French', async () => {
        await failInvoiceReads(page)
        await page.goto('/tableau')
        const kpi = page.getByTestId('invoice-clients')
        await expect(kpi).toHaveAttribute('data-kpi-state', 'error', { timeout: 15_000 })
        await expect(kpi.getByRole('alert')).toContainText(
          'Impossible de charger les données de l’indicateur : '
        )
        await expect(kpi.getByRole('alert')).toContainText('Actualisez la page pour réessayer.')
      })

      await test.step('APP-I18N-UI-STRINGS-052: the chart, the board, the timeline and the calendar fail in French', async () => {
        await expect(page.getByTestId('invoice-chart')).toContainText(
          'Impossible de charger le graphique.',
          { timeout: 15_000 }
        )
        await expect(page.getByTestId('invoice-board')).toContainText(
          'Impossible de charger les données du tableau kanban : '
        )
        await expect(page.getByTestId('invoice-timeline')).toContainText(
          'Impossible de charger les données de la chronologie : '
        )
        await expect(page.getByTestId('invoice-calendar')).toContainText(
          'Impossible de charger les données du calendrier : '
        )
        await expect(page.getByText(/Failed to load/)).toHaveCount(0)
        await page.unrouteAll({ behavior: 'ignoreErrors' })
      })

      await test.step('APP-I18N-UI-STRINGS-055: the English invoice book keeps its English words', async () => {
        // The same database: the French invoices are still filed, so none are filed again.
        await startServerWithSchema(invoiceBookApp('en'))
        await createAuthenticatedAdmin()
        await page.goto('/factures')
        await waitForIslandReady(page, '[data-island="filter-bar"]')
        await expect(invoiceRows(page).first()).toBeVisible()
        const bar = await pickField(page, 'Add filter', 'montant')
        await expect(bar.locator('[data-filter-operator-option="between"]')).toHaveText(
          'is between'
        )
        await bar.locator('[data-filter-operator-select]').last().selectOption('between')
        await bar.getByRole('textbox', { name: 'From', exact: true }).fill('100')
        await bar.getByRole('textbox', { name: 'To', exact: true }).fill('500')
        await commitFilterRow(bar)
        await expect(bar.locator('[data-filter-chip]')).toContainText('is between 100 and 500')
        await page.goto('/brouillon')
        await expect(page.getByTestId('draft-kpi')).toContainText(
          'KPI is missing a dataSource.table binding.'
        )
        await expect(page.getByText(/Il manque|Ajoutez-la/)).toHaveCount(0)
      })

      await test.step('APP-I18N-UI-STRINGS-062: boot the French studio, its author wording the chat’s placeholder', async () => {
        // A fresh database: the invoice book's tables are not the studio's.
        await startServerWithSchema(
          studioApp('fr', { 'sovrium.aiChat.placeholder': 'Votre question sur un devis…' }),
          { freshDatabase: true }
        )
        await seedQuotes(executeQuery)
        // The pages below are read signed out first: the matrix's refusal needs it.
        await page.context().clearCookies()
      })

      await test.step('APP-I18N-UI-STRINGS-056: the empty gallery, timeline and chart read French', async () => {
        await page.goto('/projets')
        await expect(
          page.getByTestId('project-gallery').locator('[data-slot="empty-title"]')
        ).toHaveText('Aucun enregistrement pour l’instant.', { timeout: 15_000 })
        await expect(page.getByTestId('project-timeline')).toContainText(
          'Aucun enregistrement sur la frise pour l’instant.'
        )
        await expect(page.getByTestId('project-chart')).toContainText(
          'Aucune donnée à afficher pour l’instant.'
        )
        await expect(page.getByText(/No records|No data to chart/)).toHaveCount(0)
      })

      await test.step('APP-I18N-UI-STRINGS-057: the tree’s filter, failed read and empty state read French', async () => {
        const release = await holdThenFail(page, FOLDER_READS, 'GET')
        await page.goto('/dossiers')
        await waitForIslandReady(page, '[data-island="tree"]')
        const tree = page.locator('[data-island="tree"]')
        await expect(tree).toContainText('Chargement…')
        await expect(
          tree.getByRole('searchbox', { name: 'Filtrer arborescence', exact: true })
        ).toHaveAttribute('placeholder', 'Filtrer')
        release()
        const failed = tree.getByRole('alert')
        await expect(failed).toContainText('Impossible de charger', { timeout: 15_000 })
        await expect(failed).toContainText('arborescence')
        await expect(failed).not.toContainText('Arborescence')
        await page.unrouteAll({ behavior: 'ignoreErrors' })
        await page.reload()
        await expect(tree).toContainText('Rien à afficher pour l’instant.')
      })

      await test.step('APP-I18N-UI-STRINGS-059: the drop zone and the bare upload button read French', async () => {
        await page.goto('/pieces')
        const zone = page.locator('#pieces-depot [data-slot="empty"]')
        await expect(zone.locator('[data-slot="empty-title"]')).toHaveText(
          'Déposez des fichiers ici'
        )
        await expect(zone.locator('[data-slot="empty-description"]')).toContainText(
          'jusqu’à 3 fichiers'
        )
        await expect(
          page.locator('#piece-simple').getByRole('button', { name: 'Envoyer un fichier' })
        ).toBeVisible()
        await page.locator('#pieces-depot input[type="file"]').setInputFiles(
          ['devis', 'facture', 'bon-de-livraison', 'avoir'].map((name) => ({
            name: `${name}-0412.pdf`,
            mimeType: 'application/pdf',
            buffer: Buffer.from(`%PDF-1.4 ${name}`),
          }))
        )
        await expect(page.locator('#pieces-depot').getByRole('alert')).toHaveText(
          'Trop de fichiers (maximum 3)'
        )
      })

      await test.step('APP-I18N-UI-STRINGS-061: the matrix and the map read French, refused then empty', async () => {
        await page.goto('/organisation')
        await expect(page.getByTestId('access-matrix')).toContainText(
          'Impossible de lire cette grille.'
        )
        await expect(page.getByTestId('access-map')).toContainText(
          'Impossible de lire cette carte.'
        )
        await createAuthenticatedAdmin()
        await page.goto('/organisation')
        await expect(page.locator('[data-matrix-empty]')).toHaveText('Rien à afficher.')
        await expect(page.locator('[data-graph-empty]')).toHaveText('Rien à afficher.')
      })

      await test.step('APP-I18N-UI-STRINGS-058: the signature pad signs, fails and reads in French', async () => {
        await page.goto('/devis/100/signer')
        await waitForIslandReady(page, '[data-island="signature-pad"]')
        await expect(page.locator('[data-signature-well]')).toHaveAttribute(
          'aria-label',
          'Zone de signature : dessinez votre signature'
        )
        await page.getByRole('button', { name: 'Saisir mon nom plutôt', exact: true }).click()
        await page.getByLabel('Nom complet', { exact: true }).fill('Lucie Ferrand')
        const release = await holdThenFail(page, SIGNATURE_UPLOAD, 'POST')
        await page.getByRole('button', { name: 'Signer', exact: true }).click()
        await expect(
          page.getByRole('button', { name: 'Signature en cours…', exact: true })
        ).toBeVisible()
        release()
        await expect(
          page.getByText(
            'La signature n’a pas pu être enregistrée. Vérifiez la connexion et signez à nouveau.'
          )
        ).toBeVisible()
        await page.unrouteAll({ behavior: 'ignoreErrors' })
        await page.goto('/devis/101/signer')
        await expect(
          page.locator('[data-slot="signature-pad-signed"] [data-slot="item-title"]')
        ).toHaveText('Signé par Camille Aubert le 30 septembre 2026')
      })

      await test.step('APP-I18N-UI-STRINGS-060: a reminder’s run is told complete in French', async () => {
        await page.goto('/devis')
        await page.getByRole('button', { name: 'Relancer' }).first().click()
        await expect(
          page.locator(
            '[data-sonner-toaster] [data-toast][data-variant="success"] [data-toast-message]'
          )
        ).toHaveText('Action terminée.')
      })

      await test.step('APP-I18N-UI-STRINGS-062: the chat’s placeholder reads the author’s words', async () => {
        await page.goto('/assistant')
        await waitForIslandReady(page, '[data-island="ai-chat"]')
        await expect(
          page.locator('[data-component="ai-chat"] [data-testid="chat-input"]')
        ).toHaveAttribute('placeholder', 'Votre question sur un devis…')
      })

      await test.step('APP-I18N-UI-STRINGS-064: the English studio keeps its English words', async () => {
        // The same database: the quotes are still filed, so none are filed again.
        await startServerWithSchema(studioApp('en'))
        await page.context().clearCookies()
        await page.goto('/projets')
        await expect(
          page.getByTestId('project-gallery').locator('[data-slot="empty-title"]')
        ).toHaveText('No records yet.', { timeout: 15_000 })
        await expect(page.getByTestId('project-chart')).toContainText('No data to chart yet.')
        await page.goto('/organisation')
        await expect(page.getByTestId('access-matrix')).toContainText(
          'This grid could not be read.'
        )
        await createAuthenticatedAdmin()
        await page.goto('/devis/101/signer')
        await expect(
          page.locator('[data-slot="signature-pad-signed"] [data-slot="item-title"]')
        ).toHaveText('Signed by Camille Aubert on 30 September 2026')
        await expect(page.getByText(/Signé par|Rien à afficher|Aucun enregistrement/)).toHaveCount(
          0
        )
      })

      await test.step('APP-I18N-UI-STRINGS-063: the French console’s conversation list fails, retries and is empty in French', async () => {
        // The console with API keys on: one boot serves 063, 074 and 073.
        await startServerWithSchema(consoleKeysApp, {
          adminBootstrap: CONSOLE_ADMIN,
          freshDatabase: true,
        })
        await signIn({ email: CONSOLE_ADMIN.email, password: CONSOLE_ADMIN.password })
        await page.goto('/_admin/profile')
        await saveConsoleLanguage(page, 'fr-FR')
        const release = await holdThenFail(page, CONVERSATION_LIST, 'GET')
        await page.goto('/_admin/conversations/comptable')
        await expect(
          page.getByRole('status', { name: 'Chargement des conversations', exact: true })
        ).toBeVisible()
        release()
        const failed = page.getByRole('region', { name: 'Échec du chargement', exact: true })
        await expect(failed).toContainText('Impossible de charger les conversations', {
          timeout: 15_000,
        })
        await page.unrouteAll({ behavior: 'ignoreErrors' })
        await failed.getByRole('button', { name: 'Réessayer', exact: true }).click()
        await expect(
          page.getByRole('region', { name: 'Aucune conversation pour l’instant', exact: true })
        ).toBeVisible()
      })

      await test.step('APP-I18N-UI-STRINGS-074: the French console’s search reads French, no composer is offered, and the Welcome chat speaks « tu »', async () => {
        const search = page.getByRole('searchbox', {
          name: 'Rechercher des conversations',
          exact: true,
        })
        await expect(search).toHaveAttribute('placeholder', 'Rechercher…')
        await expect(page.getByRole('button', { name: 'Nouvelle conversation' })).toHaveCount(0)
        await expect(page.getByRole('textbox', { name: 'Écrire à l’agent' })).toHaveCount(0)
        await expectConsoleChatSaysTu(page)
      })

      await test.step('APP-I18N-UI-STRINGS-073: the French console’s API-key manager reads French', async () => {
        // The same boot, the operator still signed in with French saved.
        await page.goto('/_admin/api-keys')
        await expect(page.getByText('Tu n’as encore aucune clé d’API.')).toBeVisible()
        await page.getByRole('button', { name: 'Créer une clé', exact: true }).click()
        const dialog = page.getByRole('dialog', { name: 'Créer une clé d’API', exact: true })
        await expect(
          dialog.getByRole('button', { name: 'Générer la clé', exact: true })
        ).toBeVisible()
      })

      await test.step('APP-I18N-UI-STRINGS-065: the passkey refusal and the SSO form read French', async () => {
        await page.context().clearCookies()
        await withSignInApp('fr', startServerWithSchema, async () => {
          await withoutPasskeyCodecs(page)
          await page.goto('/cle')
          await waitForIslandReady(page, '[data-island="auth-form"]')
          await page
            .getByRole('button', { name: 'Se connecter avec une clé d’accès', exact: true })
            .click()
          await expect(page.locator('#passkey-sign-in').getByRole('alert')).toHaveText(
            'Ce navigateur ne prend pas en charge les clés d’accès.'
          )
          await page.goto('/connexion')
          await waitForIslandReady(page, '[data-island="auth-form"]')
          await page
            .getByRole('textbox', { name: 'E-mail professionnel', exact: true })
            .fill('lea.martin@exemple.test')
          await page.getByRole('button', { name: 'Continuer', exact: true }).click()
          await expect(page.locator('#sso-sign-in').getByRole('alert')).toHaveText(
            'Aucun fournisseur de connexion n’est configuré pour exemple.test.'
          )
        })
      })

      await test.step('APP-I18N-UI-STRINGS-066: the hosted form’s drop zone, user picker and save bar read French', async () => {
        // A fresh database: the worksite desk's tables are not the console's.
        await startServerWithSchema(worksitesApp('fr'), { freshDatabase: true })
        await seedWorksites(executeQuery)
        await page.goto('/forms/demande-de-chantier')
        await expect(page.locator('[data-form-dropzone="plan"]')).toHaveText(
          'Déposez des fichiers ici ou cliquez pour parcourir'
        )
        await expectUserPickerPrompt(page, 'Choisissez un utilisateur…')
        await expect(page.locator('[data-form-discard]')).toHaveText('Annuler les modifications')
        await page.getByLabel('Nom du chantier').fill('Rénovation Ferrand')
        await expect(page.locator('[data-form-changes]')).toHaveText(
          '1 modification non enregistrée'
        )
      })

      await test.step('APP-I18N-UI-STRINGS-089: the paged record picker offers the rest and counts it in French', async () => {
        // Before 067 deletes a worksite: the picker pages through both.
        await page.goto('/planning')
        await waitForIslandReady(page, '[data-island="record-picker"]')
        const picker = page.getByTestId('worksite-picker')
        await picker.click()
        await expect(page.getByRole('option')).toHaveCount(1)
        const more = picker.getByRole('button', { name: 'Afficher 1 de plus', exact: true })
        await expect(more).toBeVisible()
        await more.click()
        await expect(page.getByRole('option')).toHaveCount(2)
        await expect(picker).toContainText('2 sur 2')
        await expect(picker).not.toContainText(/Load \d+ more|2 of 2/)
      })

      await test.step('APP-I18N-UI-STRINGS-067: the delete prompt, the deleted record and the finished upload read French', async () => {
        // A delete writes, and a write needs a signed-in reader.
        await createAuthenticatedAdmin()
        await page.goto('/chantiers/101/supprimer')
        await waitForIslandReady(page)
        const control = page.locator('#delete-worksite').first()
        await control.getByRole('button', { name: 'Supprimer le chantier', exact: true }).click()
        await expect(control).toContainText('Voulez-vous vraiment continuer ?')
        await expect(control.getByRole('button', { name: 'Annuler', exact: true })).toBeVisible()
        await control
          .getByRole('button', { name: 'Confirmer : Supprimer le chantier', exact: true })
          .click()
        await expect(control).toContainText('Cet enregistrement a été supprimé.')
        await page.goto('/chantiers/100/modifier')
        await expect(page.getByTestId('upload-progress')).toHaveText('Envoi terminé')
      })

      await test.step('APP-I18N-UI-STRINGS-088: the grid’s link and person pickers name their search in French', async () => {
        // The renovation: 067 deleted the terrace.
        await executeQuery(
          "INSERT INTO affectations (id, intitule, chantier) VALUES (100, 'Pose du dallage', 100)"
        )
        await page.goto('/affectations')
        await waitForIslandReady(page, '[data-island="table"]')
        await page.locator('td[data-field="chantier"]').first().dblclick()
        await expect(
          page.getByRole('combobox', { name: 'Rechercher dans chantiers', exact: true })
        ).toHaveAttribute('placeholder', 'Rechercher par nom')
        await page.keyboard.press('Escape')
        await page.locator('td[data-field="equipier"]').first().dblclick()
        await expect(
          page.getByRole('combobox', { name: 'Rechercher des personnes', exact: true })
        ).toHaveAttribute('placeholder', 'Rechercher par nom')
        await page.keyboard.press('Escape')
        await expect(page.getByRole('combobox', { name: /^Search / })).toHaveCount(0)
      })

      await test.step('APP-I18N-UI-STRINGS-068: the empty map, its zoom and an empty column read French', async () => {
        await page.goto('/carte')
        const map = page.getByTestId('site-map')
        await expect(map).toContainText('Aucun lieu à afficher.', { timeout: 15_000 })
        await expect(map).toContainText('Aucun fond de carte configuré')
        await expect(map.getByRole('button', { name: 'Zoom avant', exact: true })).toBeVisible()
        await expect(
          page
            .getByTestId('worksite-board')
            .locator('[data-column="a-planifier"] [data-slot="kanban-column-empty"]')
        ).toHaveText('Aucun enregistrement')
      })

      await test.step('APP-I18N-UI-STRINGS-117: each count of the board is named in French, one record or several', async () => {
        // 067 deleted one of the two worksites under way: one to plan and one under
        // way are filed for this step, and removed at its end.
        await executeQuery(
          "INSERT INTO chantiers (id, nom, statut, budget) VALUES (102, 'Verrière Colline', 'a-planifier', 5200), (103, 'Véranda Tissot', 'en-cours', 8100)"
        )
        await page.goto('/carte')
        const board = page.getByTestId('worksite-board')
        await expect(board.locator('[data-column="en-cours"] [data-slot="badge"]')).toHaveAttribute(
          'aria-label',
          '2 enregistrements',
          { timeout: 15_000 }
        )
        await expect(
          board.locator('[data-column="a-planifier"] [data-slot="badge"]')
        ).toHaveAttribute('aria-label', '1 enregistrement')
        await expect(board.locator('[aria-label*="records"]')).toHaveCount(0)
        await executeQuery('DELETE FROM chantiers WHERE id IN (102, 103)')
      })

      await test.step('APP-I18N-UI-STRINGS-072: the untitled charts are named in French', async () => {
        await page.goto('/graphiques')
        await expect(
          page.getByRole('img', { name: 'Graphique en barres', exact: true })
        ).toBeVisible({ timeout: 15_000 })
        await expect(
          page.getByRole('img', { name: 'Graphique en secteurs', exact: true })
        ).toBeVisible()
      })

      await test.step('APP-I18N-UI-STRINGS-069: the ⌘K palette reads and answers French', async () => {
        await openPalette(page)
        const palette = page.getByRole('dialog', { name: 'Palette de commandes', exact: true })
        await expect(palette.getByRole('combobox')).toHaveAttribute('placeholder', 'Rechercher…')
        await expect(palette.getByText('Actions rapides', { exact: true })).toBeVisible()
        await palette.getByRole('option', { name: 'Basculer le mode sombre', exact: true }).click()
        await expect(lastToast(page)).toHaveText('Mode sombre activé')
        await page.goto('/raccourcis')
        await openPalette(page)
        await page.getByRole('combobox').fill('facturer')
        await expect(page.getByText('Aucun résultat.', { exact: true })).toBeVisible()
      })

      await test.step('APP-I18N-UI-STRINGS-070: the date picker and the period picker are named in French', async () => {
        await page.goto('/planning')
        const day = page.getByRole('button', { name: 'Choisir une date', exact: true })
        await expect(day).toBeEnabled({ timeout: 15_000 })
        await day.click()
        await expect(
          page.getByRole('dialog', { name: 'Choisir la date', exact: true })
        ).toBeVisible()
        await page.keyboard.press('Escape')
        await page
          .getByTestId('period')
          .getByRole('button', { name: 'Choisir une période', exact: true })
          .click()
        await expect(
          page.getByRole('dialog', { name: 'Choisir la période', exact: true })
        ).toBeVisible()
        await page.keyboard.press('Escape')
      })

      await test.step('APP-I18N-UI-STRINGS-071: the panels, the record picker, the select and the typed confirmation name themselves in French', async () => {
        await expect(page.getByTestId('planning-panes')).toHaveAttribute('aria-label', 'Panneaux')
        await expect(
          page.getByRole('separator', { name: 'Redimensionner les panneaux', exact: true })
        ).toBeVisible()
        await expect(
          page.getByRole('combobox', { name: 'Rechercher des enregistrements', exact: true })
        ).toBeVisible()
        await expect(
          page.locator('#status-choice').getByRole('button', { name: 'Ouvrir les options' })
        ).toBeVisible()
        await page.goto('/chantiers/100/archiver')
        await page.locator('#open-archive').click()
        await expect(
          page.getByRole('alertdialog').getByRole('textbox', {
            name: 'Pour confirmer, saisissez « Rénovation Ferrand »',
            exact: true,
          })
        ).toBeVisible()
      })

      await test.step('APP-I18N-UI-STRINGS-076: the record picker searches and finds nothing in French, and so does the select', async () => {
        const held: Array<() => Promise<void>> = []
        await page.route('**/api/tables/chantiers/records**', (route) => {
          // A request the page already gave up on is not continued.
          held.push(() => route.continue().catch(() => undefined))
        })
        await page.goto('/planning')
        await waitForIslandReady(page, '[data-island="record-picker"]')
        const picker = page.getByTestId('worksite-picker')
        await picker
          .getByRole('combobox', { name: 'Rechercher des enregistrements', exact: true })
          .fill('Véranda Morel')
        await expect(picker).toContainText('Recherche…')
        await page.unroute('**/api/tables/chantiers/records**')
        for (const release of held) await release()
        await expect(picker).toContainText('Aucun enregistrement correspondant')
        await expect(picker).not.toContainText('No matching records')
        await page.locator('#status-choice').getByRole('combobox').fill('Terminé')
        await expect(page.locator('[data-slot="combobox-empty"]')).toHaveText('Aucun résultat')
      })

      await test.step('APP-I18N-UI-STRINGS-084: boot the French order desk, with a speech endpoint', async () => {
        // A fresh database, spawned: dictation needs the speech endpoint's env.
        await startServerWithSchema(orderDeskApp('fr'), {
          env: ai.getSpeechEnv(),
          mode: 'spawn',
          freshDatabase: true,
        })
        await seedOrderDesk(executeQuery)
      })

      await test.step('APP-I18N-UI-STRINGS-085: the folded chart names its remainder « Autres »', async () => {
        await page.goto('/ventes')
        const legend = page.getByTestId('sales-donut').getByRole('list')
        await expect(legend.getByRole('listitem')).toHaveText([
          /Reliure/,
          /Restauration/,
          /Dorure/,
          /Autres/,
        ])
      })

      await test.step('APP-I18N-UI-STRINGS-083: the rich-text toolbar names its tools in French', async () => {
        await page.goto('/commandes/100/notes')
        const field = page.locator('[data-rich-text-field="notes"]')
        await expect(field.locator('.ProseMirror')).toBeVisible()
        for (const name of ['Gras', 'Barré', 'Liste numérotée', 'Insérer un tableau']) {
          await expect(field.getByRole('button', { name, exact: true })).toBeVisible()
        }
        await expect(
          field.getByRole('button', { name: /^(Bold|Italic|Heading|Link)$/ })
        ).toHaveCount(0)
      })

      await test.step('APP-I18N-UI-STRINGS-077: the grid’s live notice, fill handle, refused fill and editor read French', async () => {
        await createAuthenticatedUser({
          email: 'lea@atelier-lumen.example',
          password: DESK_PASSWORD,
          name: 'Léa Ferrand',
        })
        await dropPageConnection(page)
        await page.goto('/commandes')
        await waitForIslandReady(page, '[data-island="table"]')
        await expect(
          page.getByText(
            'Les mises à jour en direct sont interrompues — reconnexion en cours. Cette vue peut ne pas afficher les dernières modifications.'
          )
        ).toBeVisible()
        await orderCell(page, 0, 'client').click()
        await expect(page.locator('[data-fill-handle]')).toHaveAttribute(
          'title',
          'Faire glisser pour remplir'
        )
        await dragFillOnto(page, orderCell(page, 0, 'montant'))
        const refusal = page.locator('[data-fill-refusal]')
        await expect(refusal).toContainText(
          'Montant attend un nombre — cette colonne n’a pas été modifiée.'
        )
        await refusal.getByRole('button', { name: 'Fermer', exact: true }).click()
        await expect(refusal).toHaveCount(0)
        await orderCell(page, 0, 'etiquettes').dblclick()
        await expect(page.getByRole('group', { name: /^Modifier / })).toHaveCount(1)
        await page.keyboard.press('Escape')
      })

      await test.step('APP-I18N-UI-STRINGS-080: the hosted form’s refusal reads French, the API keeps its English', async () => {
        const first = await request.post('/api/forms/inscription-atelier/submissions', {
          data: { nom: 'Léa Ferrand' },
        })
        expect(first.status()).toBe(201)
        await page.goto('/forms/inscription-atelier')
        await page.getByLabel('Votre nom').fill('Paul Aubert')
        await page.locator('form button[type="submit"]').click()
        await expect(
          page.getByText('Ce formulaire a atteint son nombre maximal de réponses.')
        ).toBeVisible()
        const refused = await request.post('/api/forms/inscription-atelier/submissions', {
          data: { nom: 'Claire Martin' },
        })
        // 403 OK: a public form past its cap refuses everyone alike; nothing is enumerated
        expect(refused.status()).toBe(403)
        const body = (await refused.json()) as { error: string; message: string }
        expect(body.error).toBe('submission limit reached')
        expect(body.message).toBe('This form has reached its submission limit')
      })

      await test.step('APP-I18N-UI-STRINGS-087: the new row invites a choice and refuses an empty client in French', async () => {
        await page.goto('/commandes')
        await waitForIslandReady(page, '[data-island="table"]')
        await page.getByRole('button', { name: '+ Nouvelle ligne', exact: true }).click()
        const newRow = page.locator('tr[data-add-row-open="true"]')
        await expect(newRow.locator('td[data-field="etiquettes"]')).toContainText(
          'Choisir étiquettes…'
        )
        const amount = newRow.getByRole('spinbutton', { name: 'Montant', exact: true })
        await amount.fill('320')
        await amount.press('Enter')
        await expect(newRow.getByRole('alert')).toHaveText('Le champ Client est obligatoire')
        await expect(newRow).not.toContainText(/Pick |is required/)
      })

      await test.step('APP-I18N-UI-STRINGS-090: the slash menu offers and matches its blocks in French, and the cap refuses in French', async () => {
        await page.goto('/commandes/100/notes')
        const field = page.locator('[data-rich-text-field="notes"]')
        const editor = field.locator('.ProseMirror').first()
        await editor.click()
        await page.keyboard.type('/')
        const items = page.locator('[data-slash-menu] [data-slash-menu-item]')
        await expect(items).toHaveText([
          'Titre',
          'Liste à puces',
          'Liste numérotée',
          'Citation',
          'Bloc de code',
          'Ligne horizontale',
          'Tableau',
        ])
        await page.keyboard.type('tit')
        await expect(items).toHaveText(['Titre'])
        await editor.evaluate((element, oversize: string) => {
          element.innerHTML = `<p>${oversize}</p>`
          element.dispatchEvent(new Event('input', { bubbles: true }))
        }, 'Dorure à la feuille d’or sur reliure cuir. '.repeat(6))
        await expect(field.locator('[data-form-error="notes"]').first()).toHaveText(
          'Le contenu dépasse la limite de 200 caractères'
        )
      })

      await test.step('APP-I18N-UI-STRINGS-079: the CSV import reads French from its drop zone to its result', async () => {
        await page.goto('/commandes')
        await waitForIslandReady(page, '[data-island="table"]')
        await page.getByRole('button', { name: 'Importer des commandes', exact: true }).click()
        const dialog = page.getByRole('dialog')
        await expect(dialog.locator('[data-slot="dialog-title"]')).toHaveText('Importer un CSV')
        await expect(dialog).toContainText('Glisser-déposer un fichier CSV ici')
        const chooser = page.waitForEvent('filechooser')
        await dialog.getByText('Parcourir les fichiers', { exact: true }).click()
        await (
          await chooser
        ).setFiles({ name: 'commandes.csv', mimeType: 'text/csv', buffer: Buffer.from(ORDERS_CSV) })
        await dialog.getByRole('button', { name: 'Suivant', exact: true }).click()
        await expect(
          dialog.getByRole('table', { name: 'Correspondance des colonnes' })
        ).toBeVisible()
        await dialog.getByRole('button', { name: 'Suivant', exact: true }).click()
        await expect(
          dialog.getByRole('group', {
            name: 'Si une ligne est déjà dans l’application',
            exact: true,
          })
        ).toBeVisible()
        await dialog
          .getByRole('radio', { name: 'Ajouter la ligne quand même', exact: true })
          .check()
        await dialog.getByRole('button', { name: 'Importer', exact: true }).click()
        await expect(dialog).toContainText('2 enregistrements importés')
        await dialog.getByRole('button', { name: 'Terminé', exact: true }).click()
      })

      await test.step('APP-I18N-UI-STRINGS-082: the readers of the page and the comment controls read French', async () => {
        await request.post('/api/tables/commandes/records/100/comments', {
          data: { content: 'Le client veut une dorure à chaud.' },
        })
        await page.goto('/commandes/100/fil')
        await expect(page.getByText('Le client veut une dorure à chaud.')).toBeVisible()
        await expect(page.getByTestId('presence-indicator')).toHaveAttribute(
          'aria-label',
          'Personnes consultant cette page'
        )
        await page.getByRole('button', { name: 'Modifier', exact: true }).click()
        await expect(
          page.getByRole('textbox', { name: 'Modifier le commentaire', exact: true })
        ).toBeVisible()
        await page.getByRole('button', { name: 'Annuler', exact: true }).click()
        await page.getByRole('button', { name: 'Supprimer', exact: true }).click()
        const confirm = page.getByRole('alertdialog', {
          name: 'Supprimer le commentaire',
          exact: true,
        })
        await expect(confirm).toContainText(
          'Voulez-vous vraiment supprimer ce commentaire de Léa Ferrand ?'
        )
        await confirm.getByRole('button', { name: 'Annuler', exact: true }).click()
      })

      await test.step('APP-I18N-UI-STRINGS-091: the chat’s built-in placeholder asks, with « vous », to ask a question', async () => {
        // The desk's chat declares no placeholder. The not-configured notice
        // needs a host with no provider, a boot of its own: its @spec holds it.
        await page.goto('/assistant')
        await waitForIslandReady(page, '[data-island="ai-chat"]')
        await expect(
          page.locator('[data-component="ai-chat"] [data-testid="chat-input"]')
        ).toHaveAttribute('placeholder', 'Posez une question…')
      })

      await test.step('APP-I18N-UI-STRINGS-084: the dictation button and its two refusals read French', async () => {
        await refuseMicrophone(page)
        await page.goto('/assistant')
        await expect(
          page
            .locator('[data-component="ai-chat"]')
            .getByRole('button', { name: 'Maintenir pour parler', exact: true })
        ).toBeVisible()
        await pressToTalk(page)
        await expect(page.getByTestId('chat-voice-error')).toHaveText(
          'L’accès au micro a été refusé.'
        )
        await withoutRecorder(page)
        await page.reload()
        await pressToTalk(page)
        await expect(page.getByTestId('chat-voice-error')).toHaveText(
          'Ce navigateur ne peut pas enregistrer depuis un micro.'
        )
      })

      await test.step('APP-I18N-UI-STRINGS-081: a new API key, the second step and a forgotten password read French', async () => {
        await signUp({
          email: 'ines@atelier-lumen.example',
          password: DESK_PASSWORD,
          name: 'Inès Garnier',
        })
        await page.goto('/cles')
        await waitForIslandReady(page, '[data-island="auth-form"]')
        const keyForm = page.locator('#create-key')
        await keyForm.getByLabel('Nom', { exact: true }).fill('Export comptable')
        await keyForm.getByRole('button', { name: 'Créer la clé', exact: true }).click()
        await expect(
          page.getByText('Copiez cette clé maintenant — elle ne sera plus affichée.')
        ).toBeVisible()
        await expect(
          page.getByRole('checkbox', { name: 'J’ai copié cette clé', exact: true })
        ).toBeVisible()
        await enableTwoStepFor(page)
        await page.request.post('/api/auth/sign-out')
        await page.context().clearCookies()
        await page.goto('/connexion')
        const signInForm = page.locator('#sign-in')
        await signInForm.getByLabel('E-mail').fill('ines@atelier-lumen.example')
        await signInForm.getByLabel('Mot de passe', { exact: true }).fill(DESK_PASSWORD)
        await signInForm.getByRole('button', { name: 'Se connecter', exact: true }).click()
        await expect(page).toHaveURL(/\/double-etape$/)
        const secondStep = page.locator('#second-step')
        await expect(
          secondStep.getByRole('textbox', { name: 'Code de vérification', exact: true })
        ).toBeVisible()
        await expect(
          secondStep.getByRole('checkbox', { name: 'Faire confiance à cet appareil', exact: true })
        ).toBeVisible()
        await expect(
          secondStep.getByRole('button', { name: 'Vérifier', exact: true })
        ).toBeVisible()
        await page.context().clearCookies()
        await page.goto('/mot-de-passe-oublie')
        const forgot = page.locator('#forgot-password')
        await forgot.getByLabel('E-mail').fill('ines@atelier-lumen.example')
        await forgot.locator('button[type="submit"]').click()
        await expect(page.locator('[data-success]')).toHaveText(
          'Vérifiez vos e-mails — un lien de réinitialisation vous a été envoyé'
        )
      })

      await test.step('APP-I18N-UI-STRINGS-086: the English order desk keeps its English words', async () => {
        // One instance carries both English desks, so 086 and 075 share a boot.
        await startServerWithSchema(englishDesksApp, { freshDatabase: true })
        await seedOrderDesk(executeQuery)
        await seedWorksites(executeQuery)
        await createAuthenticatedUser({
          email: 'lea@atelier-lumen.example',
          password: DESK_PASSWORD,
          name: 'Léa Ferrand',
        })
        await page.goto('/commandes')
        await waitForIslandReady(page, '[data-island="table"]')
        await orderCell(page, 0, 'client').click()
        await expect(page.locator('[data-fill-handle]')).toHaveAttribute('title', 'Drag to fill')
        await dragFillOnto(page, orderCell(page, 0, 'montant'))
        await expect(page.locator('[data-fill-refusal]')).toContainText(
          'Amount takes a number — that column was left unchanged.'
        )
        await page.getByRole('button', { name: 'Import orders', exact: true }).click()
        await expect(page.getByRole('dialog').locator('[data-slot="dialog-title"]')).toHaveText(
          'Import CSV'
        )
        await page.keyboard.press('Escape')
        await page.goto('/ventes')
        await expect(
          page.getByTestId('sales-donut').getByRole('list').getByRole('listitem').last()
        ).toHaveText(/Other/)
        await page.goto('/commandes/100/notes')
        await expect(
          page
            .locator('[data-rich-text-field="notes"]')
            .getByRole('button', { name: 'Bold', exact: true })
        ).toBeVisible()
        await page.goto('/commandes/100/fil')
        await expect(page.getByTestId('presence-indicator')).toHaveAttribute(
          'aria-label',
          'Users viewing this page'
        )
        await expect(
          page.getByText(/Faire glisser|Importer un fichier|Autres|Copiez cette clé|Modifier/)
        ).toHaveCount(0)
      })

      await test.step('APP-I18N-UI-STRINGS-075: the English worksite desk keeps its English words', async () => {
        // The same boot as 086: the English desks share one instance.
        await page.goto('/forms/demande-de-chantier')
        await expect(page.locator('[data-form-dropzone="plan"]')).toHaveText(
          'Drop files here or click to browse'
        )
        await expect(page.locator('[data-form-changes]')).toHaveText('No unsaved changes')
        await page.goto('/carte')
        await expect(page.getByTestId('site-map')).toContainText('No locations to show.', {
          timeout: 15_000,
        })
        await page.goto('/graphiques')
        await expect(page.getByRole('img', { name: 'Bar chart', exact: true })).toBeVisible({
          timeout: 15_000,
        })
        await page.goto('/planning')
        await expect(page.getByRole('button', { name: 'Pick a date', exact: true })).toBeEnabled({
          timeout: 15_000,
        })
        await expect(page.getByTestId('planning-panes')).toHaveAttribute('aria-label', 'Split pane')
        await expect(
          page.getByText(/Choisir une date|Aucun lieu|Graphique en barres|Déposez/)
        ).toHaveCount(0)
      })

      await test.step('APP-I18N-UI-STRINGS-092: the new row, the grid’s pickers, the paged picker and the slash menu keep their English words', async () => {
        // The same boot as 086, Léa still signed in.
        await page.goto('/commandes')
        await waitForIslandReady(page, '[data-island="table"]')
        await page.getByRole('button', { name: '+ New row', exact: true }).click()
        const newRow = page.locator('tr[data-add-row-open="true"]')
        await expect(newRow.locator('td[data-field="etiquettes"]')).toContainText('Pick tags…')
        const amount = newRow.getByRole('spinbutton', { name: 'Amount', exact: true })
        await amount.fill('320')
        await amount.press('Enter')
        await expect(newRow.getByRole('alert')).toHaveText('Client is required')
        await page.goto('/commandes/100/notes')
        const field = page.locator('[data-rich-text-field="notes"]')
        const editor = field.locator('.ProseMirror').first()
        await editor.click()
        await page.keyboard.type('/')
        await expect(page.locator('[data-slash-menu] [data-slash-menu-item]')).toHaveText([
          'Heading',
          'Bullet list',
          'Ordered list',
          'Blockquote',
          'Code block',
          'Horizontal rule',
          'Table',
        ])
        await editor.evaluate((element, oversize: string) => {
          element.innerHTML = `<p>${oversize}</p>`
          element.dispatchEvent(new Event('input', { bubbles: true }))
        }, 'Gold leaf gilding on a leather binding. '.repeat(6))
        await expect(field.locator('[data-form-error="notes"]').first()).toHaveText(
          'Content exceeds maximum of 200 characters'
        )
        await executeQuery(
          "INSERT INTO affectations (id, intitule, chantier) VALUES (100, 'Paving the terrace', 101)"
        )
        await page.goto('/affectations')
        await waitForIslandReady(page, '[data-island="table"]')
        await page.locator('td[data-field="chantier"]').first().dblclick()
        await expect(
          page.getByRole('combobox', { name: 'Search chantiers', exact: true })
        ).toHaveAttribute('placeholder', 'Search by nom')
        await page.keyboard.press('Escape')
        await page.locator('td[data-field="equipier"]').first().dblclick()
        await expect(
          page.getByRole('combobox', { name: 'Search people', exact: true })
        ).toHaveAttribute('placeholder', 'Search by name')
        await page.keyboard.press('Escape')
        await page.goto('/planning')
        await waitForIslandReady(page, '[data-island="record-picker"]')
        const picker = page.getByTestId('worksite-picker')
        await picker.click()
        await picker.getByRole('button', { name: 'Load 1 more', exact: true }).click()
        await expect(picker).toContainText('2 of 2')
        await expect(page.getByText(/Afficher|sur 2|Rechercher|Choisir/)).toHaveCount(0)
      })
    }
  )
})
