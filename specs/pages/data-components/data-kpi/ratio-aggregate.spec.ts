/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, createTempConfigFile, cleanupTempConfigFile } from '@/specs/fixtures'
import { captureCliCommand } from '@/specs/fixtures/cli'
import { recordTableReads } from '@/specs/helpers/aggregate-reads'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for a KPI's ratio aggregate — `kpiAggregate: { function: ratio,
 * numerator: { filter }, denominator: { filter } }`.
 *
 * Source story: docs/user-stories/as-developer/pages/data-components/data-kpi.md
 *   → US-PAGES-DATA-COMPONENTS-DATA-KPI-RATIO
 */

/**
 * A prospecting desk's reply rate (APP-PAGES-KPI-025 … -027).
 *
 * `conversations` holds the LinkedIn and email threads the desk opened. The
 * tile is bound to the LinkedIn ones (`dataSource.filter`), and counts, among
 * those that left the draft stage (`status` is not empty), the ones that got a
 * reply. Seeded by {@link REPLY_RATE_SEED}: eight LinkedIn threads sent, three
 * of them replied; one LinkedIn draft with no status (outside the denominator);
 * two email threads replied (outside the data source, so in neither count).
 * The rate is therefore 3 / 8 = 37.5 % — and any reading that ignores the data
 * source filter (5 / 10), the denominator filter (3 / 9) or both (5 / 11) prints
 * a different figure.
 */
const replyRateApp = (dataSourceFilter: 'linkedin' | 'fax' = 'linkedin') =>
  ({
    name: 'kpi-reply-rate',
    auth: { strategies: [{ type: 'emailAndPassword' as const }] },
    tables: [
      {
        name: 'conversations',
        permissions: { read: 'authenticated' as const },
        fields: [
          { name: 'contact', type: 'single-line-text' as const },
          { name: 'channel', type: 'single-line-text' as const },
          { name: 'status', type: 'single-line-text' as const },
        ],
      },
    ],
    pages: [
      {
        name: 'prospecting',
        path: '/prospecting',
        meta: { lang: 'en-US', title: 'Prospecting', description: 'Reply rate' },
        components: [
          {
            type: 'kpi' as const,
            label: 'LinkedIn reply rate',
            props: { 'data-testid': 'reply-rate' },
            dataSource: {
              table: 'conversations',
              filter: [{ field: 'channel', operator: 'eq' as const, value: dataSourceFilter }],
            },
            kpiAggregate: {
              function: 'ratio' as const,
              numerator: {
                filter: [{ field: 'status', operator: 'eq' as const, value: 'replied' }],
              },
              denominator: { filter: [{ field: 'status', operator: 'isNotEmpty' as const }] },
            },
            kpiFormat: { type: 'percentage' as const },
          },
        ],
      },
    ],
  }) as const

const PAGE_DATA_BLOCK = /<script\b[^>]*\bid="sovrium-page-data"[^>]*>([\s\S]*?)<\/script>/

/**
 * APP-PAGES-KPI-025's read, observed where it happens: the page carries the
 * answers its widgets would ask for at mount (DEC-1670). The prospecting page
 * carries exactly one answer about the conversations, the aggregate read, equal
 * to what the same reader's GET of it answers, and the browser asks the table
 * nothing more. A page of records counted in the browser, or a second read for
 * one of the two counts, would be a second entry or a request.
 */
const expectOneAggregateReadCarried = async (
  page: Page,
  tableReads: readonly string[]
): Promise<void> => {
  const response = await page.request.get('/prospecting')
  expect(response.status()).toBe(200)
  const block = PAGE_DATA_BLOCK.exec(await response.text())
  expect(block, 'the page carries no data block').not.toBeNull()
  const { answers } = JSON.parse(block?.[1] ?? '{}') as {
    readonly answers: Readonly<Record<string, { readonly status: number; readonly body: unknown }>>
  }
  const conversationKeys = Object.keys(answers).filter((key) =>
    key.startsWith('/api/tables/conversations/')
  )
  expect(conversationKeys).toHaveLength(1)
  const [key = ''] = conversationKeys
  expect(new URL(key, 'http://page.invalid').pathname).toBe('/api/tables/conversations/aggregate')
  const live = await page.request.get(key)
  expect(answers[key]?.status).toBe(live.status())
  expect(answers[key]?.body).toEqual(await live.json())
  expect([...tableReads]).toEqual([])
}

const REPLY_RATE_SEED = [
  `INSERT INTO conversations (contact, channel, status) VALUES
    ('Amélie Durand', 'linkedin', 'replied'),
    ('Bruno Caron', 'linkedin', 'replied'),
    ('Chloé Martin', 'linkedin', 'replied'),
    ('David Leroy', 'linkedin', 'sent'),
    ('Emma Petit', 'linkedin', 'sent'),
    ('Farid Benali', 'linkedin', 'sent'),
    ('Gaëlle Moreau', 'linkedin', 'sent'),
    ('Hugo Lambert', 'linkedin', 'sent'),
    ('Inès Roux', 'linkedin', NULL),
    ('Jules Fontaine', 'email', 'replied'),
    ('Karim Haddad', 'email', 'replied')`,
]

test.describe('US-PAGES-DATA-COMPONENTS-DATA-KPI-RATIO: ratio aggregate', () => {
  test(
    'APP-PAGES-KPI-025: a ratio KPI shows the share of its data source matching the numerator among those matching the denominator, as a percentage with its two counts, from one aggregate read the page carries',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the reply-rate tile over LinkedIn conversations, eight sent and
      // three of them replied (plus a draft and two email replies it must not count)
      await startServerWithSchema(replyRateApp())
      await executeQuery(REPLY_RATE_SEED)
      await createAuthenticatedMember({ email: 'nadia@prospecting.example' })

      // AND: every table read the page makes is recorded, alone or in a batch
      const tableReads = recordTableReads(page, 'conversations')

      // WHEN: the desk opens the prospecting page
      await page.goto('/prospecting')
      const tile = page.getByTestId('reply-rate')

      // THEN: the figure is 3 replied out of 8 sent, written as a percentage
      await expect(tile.locator('[data-role="kpi-value"]')).toHaveText('37.5%')

      // AND: the two counts the percentage is made of read under it
      await expect(tile.locator('[data-role="kpi-caption"]')).toHaveText('3 / 8')

      // AND: both counts came from ONE aggregate read, which the page carries
      // in its data block, equal to the desk's own GET of it: never two reads,
      // never a page of records counted in the browser, and nothing asked again
      await expectOneAggregateReadCarried(page, tableReads)
    }
  )

  test(
    'APP-PAGES-KPI-026: a ratio over an empty denominator shows no figure and its 0 / 0 caption, never NaN or Infinity',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the same tile bound to a channel the desk never used — nothing
      // matches its data source, so nothing matches the denominator
      await startServerWithSchema(replyRateApp('fax'))
      await executeQuery(REPLY_RATE_SEED)
      await createAuthenticatedMember({ email: 'nadia@prospecting.example' })

      // WHEN: the desk opens the prospecting page
      await page.goto('/prospecting')
      const tile = page.getByTestId('reply-rate')

      // THEN: the caption says why there is no rate — nothing to divide by
      await expect(tile.locator('[data-role="kpi-caption"]')).toHaveText('0 / 0')

      // AND: the figure is the KPI's neutral dash, not a computed 0 % (which
      // would read as "nobody replied") and not a division artefact
      await expect(tile.locator('[data-role="kpi-value"]')).toHaveText('—')
      await expect(tile).not.toContainText('NaN')
      await expect(tile).not.toContainText('Infinity')
    }
  )

  test(
    'APP-PAGES-KPI-027: sovrium validate refuses a ratio that does not name both its numerator and its denominator',
    { tag: ['@spec', '@domain:pages'] },
    async () => {
      // GIVEN: the reply-rate tile with its denominator forgotten
      const app = replyRateApp()
      const [ratioPage] = app.pages
      const [tile] = ratioPage.components
      const configPath = await createTempConfigFile(
        JSON.stringify({
          ...app,
          pages: [
            {
              ...ratioPage,
              components: [
                {
                  ...tile,
                  kpiAggregate: {
                    function: 'ratio',
                    numerator: tile.kpiAggregate.numerator,
                  },
                },
              ],
            },
          ],
        }),
        'json'
      )

      try {
        // WHEN: the config is validated
        const { exitCode, stderr } = await captureCliCommand('validate', [configPath])

        // THEN: it is refused, and the message says what the ratio is missing
        expect(exitCode).not.toBe(0)
        expect(stderr).toContain('a ratio needs both numerator and denominator')
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  /**
   * An uptime tile: three checks of which two passed is 66.666… %, a figure whose precision is the
   * author's to choose: `kpiFormat.options.maximumFractionDigits` holds for the percentage format
   * as for a `number` one.
   */
  const uptimeApp = {
    name: 'kpi-uptime-precision',
    tables: [
      {
        name: 'checks',
        permissions: { read: 'all' as const },
        fields: [
          { name: 'target', type: 'single-line-text' as const },
          { name: 'ok', type: 'checkbox' as const },
        ],
      },
    ],
    pages: [
      {
        name: 'uptime',
        path: '/uptime',
        meta: { lang: 'en-US', title: 'Uptime', description: 'Checks passed' },
        components: (['1', '0'] as const).map((digits) => ({
          type: 'kpi' as const,
          label: `Uptime (${digits} decimals)`,
          props: { 'data-testid': `uptime-${digits}` },
          dataSource: { table: 'checks' },
          kpiAggregate: {
            function: 'ratio' as const,
            numerator: { filter: [{ field: 'ok', operator: 'eq' as const, value: true }] },
            denominator: { filter: [{ field: 'target', operator: 'isNotEmpty' as const }] },
          },
          kpiFormat: { type: 'percentage' as const, options: { maximumFractionDigits: digits } },
        })),
      },
    ],
  } as const

  test(
    'APP-PAGES-KPI-031: a percentage KPI prints its figure to the maximumFractionDigits its format declares',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: three checks, two of them passed — 66.666… % — on two tiles
      // declaring one and zero fraction digits
      await startServerWithSchema(uptimeApp)
      await executeQuery([
        `INSERT INTO checks (target, ok) VALUES
          ('api.example.com', true), ('shop.example.com', true), ('www.example.com', false)`,
      ])

      // WHEN: the operator opens the uptime page
      await page.goto('/uptime')

      // THEN (control): the ratio itself is right — two of three
      await expect(page.getByTestId('uptime-1').locator('[data-role="kpi-caption"]')).toHaveText(
        '2 / 3'
      )

      // THEN: each tile rounds to the precision it declared, never 66.667%
      await expect(page.getByTestId('uptime-1').locator('[data-role="kpi-value"]')).toHaveText(
        '66.7%'
      )
      await expect(page.getByTestId('uptime-0').locator('[data-role="kpi-value"]')).toHaveText(
        '67%'
      )
    }
  )

  /**
   * The same uptime, on a French operations page (APP-PAGES-KPI-037). French writes a decimal comma
   * and a narrow no-break space before `%`; the expected strings are taken from the browser's own
   * `Intl` so that space cannot fail the comparison on a technicality. One tile declares one
   * fraction digit, the other declares none and keeps the format's default.
   */
  /** Passed checks among the checks that name a target — the uptime ratio. */
  const UPTIME_RATIO = {
    function: 'ratio' as const,
    numerator: { filter: [{ field: 'ok', operator: 'eq' as const, value: true }] },
    denominator: { filter: [{ field: 'target', operator: 'isNotEmpty' as const }] },
  }

  const frenchUptimeApp = {
    ...uptimeApp,
    name: 'kpi-uptime-french',
    pages: [
      {
        name: 'disponibilite',
        path: '/fr/disponibilite',
        meta: { lang: 'fr-FR', title: 'Disponibilité', description: 'Contrôles réussis' },
        components: [
          {
            type: 'kpi' as const,
            label: 'Disponibilité (1 décimale)',
            props: { 'data-testid': 'disponibilite-1' },
            dataSource: { table: 'checks' },
            kpiAggregate: UPTIME_RATIO,
            kpiFormat: { type: 'percentage' as const, options: { maximumFractionDigits: '1' } },
          },
          {
            type: 'kpi' as const,
            label: 'Disponibilité',
            props: { 'data-testid': 'disponibilite' },
            dataSource: { table: 'checks' },
            kpiAggregate: UPTIME_RATIO,
            kpiFormat: { type: 'percentage' as const },
          },
        ],
      },
    ],
  } as const

  const THREE_CHECKS = [
    `INSERT INTO checks (target, ok) VALUES
      ('api.example.com', true), ('shop.example.com', true), ('www.example.com', false)`,
  ]

  test(
    'APP-PAGES-KPI-037: on a French page a percentage KPI writes its figure in French, at the precision its format declares',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: three checks, two of them passed — 66.666… % — on a French
      // page, one tile declaring one fraction digit and one declaring none
      await startServerWithSchema(frenchUptimeApp)
      await executeQuery(THREE_CHECKS)

      // WHEN: the operator opens the French uptime page
      await page.goto('/fr/disponibilite')
      await expect(page.locator('html')).toHaveAttribute('lang', 'fr-FR')
      const [oneDigit, byDefault] = await page.evaluate(() => [
        new Intl.NumberFormat('fr-FR', { style: 'percent', maximumFractionDigits: 1 }).format(
          2 / 3
        ),
        new Intl.NumberFormat('fr-FR', { style: 'percent', maximumFractionDigits: 3 }).format(
          2 / 3
        ),
      ])

      // THEN (control): the ratio itself is right — two of three
      await expect(
        page.getByTestId('disponibilite-1').locator('[data-role="kpi-caption"]')
      ).toHaveText('2 / 3')

      // THEN: the one-digit tile reads `66,7 %` — a decimal comma and the
      // space French puts before the sign — never the English `66.7%`
      const oneDigitValue = page.getByTestId('disponibilite-1').locator('[data-role="kpi-value"]')
      await expect(oneDigitValue).toHaveText(oneDigit)
      await expect(oneDigitValue).not.toHaveText('66.7%')

      // AND: the tile declaring no precision keeps the format's default
      // three digits, written in French too
      await expect(page.getByTestId('disponibilite').locator('[data-role="kpi-value"]')).toHaveText(
        byDefault
      )
    }
  )

  // ─────────────────────────────────────────────────────────────────────────
  // What the footer says about the two counts (APP-PAGES-KPI-038 … -040)
  //
  // `kpiAggregate.caption` words the footer with `{numerator}` /
  // `{denominator}`, or `false` draws none; absent, the bare « 3 / 8 » stays.
  // ─────────────────────────────────────────────────────────────────────────

  /** The LinkedIn reply rate, as every caption case below declares it. */
  const LINKEDIN_REPLY_RATE = {
    dataSource: {
      table: 'conversations',
      filter: [{ field: 'channel', operator: 'eq' as const, value: 'linkedin' }],
    },
    kpiFormat: { type: 'percentage' as const },
  }

  const replyRateAggregate = (caption?: string | false) => ({
    function: 'ratio' as const,
    numerator: { filter: [{ field: 'status', operator: 'eq' as const, value: 'replied' }] },
    denominator: { filter: [{ field: 'status', operator: 'isNotEmpty' as const }] },
    ...(caption === undefined ? {} : { caption }),
  })

  /**
   * One row of cards, top-aligned so each keeps its own height: the rate
   * worded by a caption, the rate as it is drawn by default, the rate with no
   * footer, and a plain count of the conversations beside them.
   */
  const captionedRatesApp = {
    ...replyRateApp(),
    name: 'kpi-reply-rate-captions',
    pages: [
      {
        name: 'prospecting',
        path: '/prospecting',
        meta: { lang: 'en-US', title: 'Prospecting', description: 'Reply rate' },
        components: [
          {
            type: 'grid' as const,
            props: { className: 'gap-4 items-start', columns: 4 },
            children: [
              {
                type: 'kpi' as const,
                label: 'Reply rate',
                props: { 'data-testid': 'rate-worded' },
                ...LINKEDIN_REPLY_RATE,
                kpiAggregate: replyRateAggregate(
                  '{numerator} replied out of {denominator} contacted'
                ),
              },
              {
                type: 'kpi' as const,
                label: 'Reply rate',
                props: { 'data-testid': 'rate-bare' },
                ...LINKEDIN_REPLY_RATE,
                kpiAggregate: replyRateAggregate(),
              },
              {
                type: 'kpi' as const,
                label: 'Reply rate',
                props: { 'data-testid': 'rate-no-footer' },
                ...LINKEDIN_REPLY_RATE,
                kpiAggregate: replyRateAggregate(false),
              },
              {
                type: 'kpi' as const,
                label: 'Conversations',
                props: { 'data-testid': 'conversations' },
                dataSource: { table: 'conversations' },
                kpiAggregate: { function: 'count' as const },
              },
            ],
          },
        ],
      },
    ],
  } as const

  /** The same rate on a French page, its caption a `$t:` key. */
  const frenchCaptionApp = {
    ...replyRateApp(),
    name: 'kpi-reply-rate-caption-fr',
    languages: {
      default: 'fr',
      supported: [
        { code: 'fr', locale: 'fr-FR', label: 'Français' },
        { code: 'en', locale: 'en-US', label: 'English' },
      ],
      translations: {
        fr: { 'prospection.replies': '{numerator} réponses sur {denominator} contacts' },
        en: { 'prospection.replies': '{numerator} replies out of {denominator} contacts' },
      },
    },
    pages: [
      {
        name: 'prospection',
        path: '/prospection',
        meta: { lang: 'fr', title: 'Prospection', description: 'Taux de réponse' },
        components: [
          {
            type: 'kpi' as const,
            label: 'Taux de réponse',
            props: { 'data-testid': 'taux-de-reponse' },
            ...LINKEDIN_REPLY_RATE,
            kpiAggregate: replyRateAggregate('$t:prospection.replies'),
          },
        ],
      },
    ],
  } as const

  test(
    'APP-PAGES-KPI-038: a ratio KPI with a caption writes it in its footer with the two counts in place of {numerator} and {denominator}, and one without keeps the bare 3 / 8',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the reply rate worded "{numerator} replied out of {denominator}
      // contacted", beside the same rate with no caption — 3 replied out of 8
      await startServerWithSchema(captionedRatesApp)
      await executeQuery(REPLY_RATE_SEED)
      await createAuthenticatedMember({ email: 'nadia@prospecting.example' })

      // WHEN: the desk opens the prospecting page
      await page.goto('/prospecting')
      const worded = page.getByTestId('rate-worded')
      await expect(worded.locator('[data-role="kpi-value"]')).toHaveText('37.5%')

      // THEN: the worded card's footer is the caption, the counts in place
      await expect(worded.locator('[data-slot="card-footer"]')).toHaveText(
        '3 replied out of 8 contacted'
      )

      // AND: the card declaring no caption still reads the bare counts
      await expect(page.getByTestId('rate-bare').locator('[data-slot="card-footer"]')).toHaveText(
        '3 / 8'
      )
    }
  )

  test(
    'APP-PAGES-KPI-039: a ratio KPI with caption false draws no footer, and stands as tall as the count KPI beside it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: a row of top-aligned cards — the reply rate with caption: false,
      // the same rate as drawn today, and a count of the conversations
      await startServerWithSchema(captionedRatesApp)
      await executeQuery(REPLY_RATE_SEED)
      await createAuthenticatedMember({ email: 'nadia@prospecting.example' })

      // WHEN: the desk opens the prospecting page
      await page.goto('/prospecting')
      const noFooter = page.getByTestId('rate-no-footer')
      const count = page.getByTestId('conversations')
      await expect(noFooter.locator('[data-role="kpi-value"]')).toHaveText('37.5%')
      await expect(count.locator('[data-role="kpi-value"]')).toHaveText('11')

      // THEN: the card has no footer and no counts at all
      await expect(noFooter.locator('[data-slot="card-footer"]')).toHaveCount(0)
      await expect(noFooter.locator('[data-role="kpi-caption"]')).toHaveCount(0)
      await expect(noFooter).not.toContainText('3 / 8')

      // AND: it is as tall as the count card beside it …
      const height = async (testId: string) =>
        (await page.getByTestId(testId).boundingBox())?.height ?? 0
      expect(
        Math.abs((await height('rate-no-footer')) - (await height('conversations')))
      ).toBeLessThanOrEqual(1)

      // … where the card that keeps its footer is taller (the control)
      expect(await height('rate-bare')).toBeGreaterThan((await height('conversations')) + 8)
    }
  )

  test(
    'APP-PAGES-KPI-040: a caption written as a $t: key is read in the page language, its placeholders replaced by the counts',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the reply rate on a French page, its caption the key
      // `prospection.replies`, translated "{numerator} réponses sur {denominator} contacts"
      await startServerWithSchema(frenchCaptionApp)
      await executeQuery(REPLY_RATE_SEED)
      await createAuthenticatedMember({ email: 'nadia@prospecting.example' })

      // WHEN: the desk opens the French prospecting page
      await page.goto('/prospection')
      const tile = page.getByTestId('taux-de-reponse')
      await expect(tile.locator('[data-role="kpi-value"]')).toBeVisible()

      // THEN: the footer is the French sentence, the counts in place
      await expect(tile.locator('[data-slot="card-footer"]')).toHaveText(
        '3 réponses sur 8 contacts'
      )
      await expect(tile).not.toContainText('$t:')
      await expect(tile).not.toContainText('{numerator}')
    }
  )

  // ─────────────────────────────────────────────────────────────────────────
  // A ratio bound to a view (APP-PAGES-KPI-041, -042)
  //
  // A view-bound ratio reads both counts through the view's own read. The 150
  // sent LinkedIn threads below hold their 30 replies at the END of the table,
  // so a reading limited to the first page of records (100) would print 0 %
  // where the view's rate is 30 / 150 = 20 %: the figure counts the whole view.
  // ─────────────────────────────────────────────────────────────────────────

  const viewBoundRateApp = {
    ...replyRateApp(),
    name: 'kpi-reply-rate-view',
    tables: [
      {
        ...replyRateApp().tables[0],
        views: [
          {
            id: 'linkedin',
            name: 'LinkedIn threads',
            filters: {
              and: [{ field: 'channel', operator: 'equals' as const, value: 'linkedin' }],
            },
            permissions: { read: 'authenticated' as const },
          },
          {
            id: 'fax',
            name: 'Fax threads',
            filters: { and: [{ field: 'channel', operator: 'equals' as const, value: 'fax' }] },
            permissions: { read: 'authenticated' as const },
          },
        ],
      },
    ],
    pages: [
      {
        name: 'prospecting',
        path: '/prospecting',
        meta: { lang: 'en-US', title: 'Prospecting', description: 'Reply rate' },
        components: [
          {
            type: 'kpi' as const,
            label: 'LinkedIn reply rate',
            props: { 'data-testid': 'view-rate' },
            dataSource: { table: 'conversations', view: 'linkedin' },
            kpiAggregate: replyRateAggregate('{numerator} replied out of {denominator} contacted'),
            kpiFormat: { type: 'percentage' as const },
          },
          {
            type: 'kpi' as const,
            label: 'Fax reply rate',
            props: { 'data-testid': 'empty-view-rate' },
            dataSource: { table: 'conversations', view: 'fax' },
            kpiAggregate: replyRateAggregate(),
            kpiFormat: { type: 'percentage' as const },
          },
        ],
      },
    ],
  } as const

  /**
   * 150 sent LinkedIn threads, the last 30 replied; one LinkedIn draft with no
   * status (outside the denominator); two email replies (outside the view).
   */
  const VIEW_SEED = [
    `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 150)
     INSERT INTO conversations (contact, channel, status)
     SELECT 'Prospect ' || i, 'linkedin', CASE WHEN i > 120 THEN 'replied' ELSE 'sent' END FROM n`,
    `INSERT INTO conversations (contact, channel, status) VALUES
      ('Inès Roux', 'linkedin', NULL),
      ('Jules Fontaine', 'email', 'replied'),
      ('Karim Haddad', 'email', 'replied')`,
  ]

  test(
    'APP-PAGES-KPI-041: a ratio KPI bound to a view counts both sides over every row of the view, and its caption words those counts',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the reply rate bound to the LinkedIn view — 150 threads sent,
      // the last 30 replied — with a caption
      await startServerWithSchema(viewBoundRateApp)
      await executeQuery(VIEW_SEED)
      await createAuthenticatedMember({ email: 'nadia@prospecting.example' })

      // WHEN: the desk opens the prospecting page
      await page.goto('/prospecting')
      const tile = page.getByTestId('view-rate')

      // THEN: the figure is 30 replied out of 150, over the whole view — not 0,
      // and not the share of the first page of records
      await expect(tile.locator('[data-role="kpi-value"]')).toHaveText('20%')

      // AND: the caption words the same two counts
      await expect(tile.locator('[data-slot="card-footer"]')).toHaveText(
        '30 replied out of 150 contacted'
      )
    }
  )

  test(
    'APP-PAGES-KPI-042: a ratio KPI bound to a view with no rows shows the neutral dash over its 0 / 0 footer, as a table-bound ratio does',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: a reply rate bound to the fax view, which holds no thread
      await startServerWithSchema(viewBoundRateApp)
      await executeQuery(VIEW_SEED)
      await createAuthenticatedMember({ email: 'nadia@prospecting.example' })

      // WHEN: the desk opens the prospecting page
      await page.goto('/prospecting')
      const tile = page.getByTestId('empty-view-rate')

      // THEN: no figure — the neutral dash, never a computed 0 %
      await expect(tile.locator('[data-role="kpi-value"]')).toHaveText('—')

      // AND: the footer says why: nothing to divide by
      await expect(tile.locator('[data-slot="card-footer"]')).toHaveText('0 / 0')
      await expect(tile).not.toContainText('NaN')
    }
  )

  test(
    'APP-PAGES-KPI-RATIO-REGRESSION: a prospecting desk reads its reply rate, and an unused channel shows no rate rather than a false one',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      await test.step('APP-PAGES-KPI-025: the share as a percentage with its two counts, from one aggregate read the page carries', async () => {
        await startServerWithSchema(replyRateApp())
        await executeQuery(REPLY_RATE_SEED)
        await createAuthenticatedMember({ email: 'nadia@prospecting.example' })
        const tableReads = recordTableReads(page, 'conversations')
        await page.goto('/prospecting')
        const tile = page.getByTestId('reply-rate')
        await expect(tile.locator('[data-role="kpi-value"]')).toHaveText('37.5%')
        await expect(tile.locator('[data-role="kpi-caption"]')).toHaveText('3 / 8')
        await expectOneAggregateReadCarried(page, tableReads)
      })

      await test.step('APP-PAGES-KPI-026: an empty denominator shows no figure and its 0 / 0 caption', async () => {
        await startServerWithSchema(replyRateApp('fax'), { freshDatabase: true })
        await executeQuery(REPLY_RATE_SEED)
        await createAuthenticatedMember({ email: 'nadia@prospecting.example' })
        await page.goto('/prospecting')
        const tile = page.getByTestId('reply-rate')
        await expect(tile.locator('[data-role="kpi-caption"]')).toHaveText('0 / 0')
        await expect(tile.locator('[data-role="kpi-value"]')).toHaveText('—')
        await expect(tile).not.toContainText('NaN')
      })

      await test.step('APP-PAGES-KPI-027: validate refuses a ratio missing its denominator', async () => {
        const app = replyRateApp()
        const [ratioPage] = app.pages
        const [tile] = ratioPage.components
        const configPath = await createTempConfigFile(
          JSON.stringify({
            ...app,
            pages: [
              {
                ...ratioPage,
                components: [
                  {
                    ...tile,
                    kpiAggregate: { function: 'ratio', numerator: tile.kpiAggregate.numerator },
                  },
                ],
              },
            ],
          }),
          'json'
        )
        try {
          const { exitCode, stderr } = await captureCliCommand('validate', [configPath])
          expect(exitCode).not.toBe(0)
          expect(stderr).toContain('a ratio needs both numerator and denominator')
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      })

      await test.step('APP-PAGES-KPI-RATIO-REGRESSION-2 + APP-PAGES-KPI-031: the percentage honours maximumFractionDigits', async () => {
        await startServerWithSchema(uptimeApp, { freshDatabase: true })
        await executeQuery([
          `INSERT INTO checks (target, ok) VALUES
            ('api.example.com', true), ('shop.example.com', true), ('www.example.com', false)`,
        ])
        await page.goto('/uptime')
        await expect(page.getByTestId('uptime-1').locator('[data-role="kpi-value"]')).toHaveText(
          '66.7%'
        )
        await expect(page.getByTestId('uptime-0').locator('[data-role="kpi-value"]')).toHaveText(
          '67%'
        )
      })

      await test.step('APP-PAGES-KPI-037: a French page writes the percentage in French', async () => {
        await startServerWithSchema(frenchUptimeApp, { freshDatabase: true })
        await executeQuery(THREE_CHECKS)
        await page.goto('/fr/disponibilite')
        const oneDigit = await page.evaluate(() =>
          new Intl.NumberFormat('fr-FR', { style: 'percent', maximumFractionDigits: 1 }).format(
            2 / 3
          )
        )
        await expect(
          page.getByTestId('disponibilite-1').locator('[data-role="kpi-value"]')
        ).toHaveText(oneDigit)
      })

      await test.step('APP-PAGES-KPI-038 + APP-PAGES-KPI-039: a caption words the footer, false drops it', async () => {
        await startServerWithSchema(captionedRatesApp, { freshDatabase: true })
        await executeQuery(REPLY_RATE_SEED)
        await createAuthenticatedMember({ email: 'nadia@prospecting.example' })
        await page.goto('/prospecting')
        const worded = page.getByTestId('rate-worded')
        await expect(worded.locator('[data-role="kpi-value"]')).toHaveText('37.5%')
        await expect(worded.locator('[data-slot="card-footer"]')).toHaveText(
          '3 replied out of 8 contacted'
        )
        await expect(page.getByTestId('rate-bare').locator('[data-slot="card-footer"]')).toHaveText(
          '3 / 8'
        )
        const noFooter = page.getByTestId('rate-no-footer')
        await expect(noFooter.locator('[data-role="kpi-value"]')).toHaveText('37.5%')
        await expect(
          page.getByTestId('conversations').locator('[data-role="kpi-value"]')
        ).toHaveText('11')
        await expect(noFooter.locator('[data-slot="card-footer"]')).toHaveCount(0)
        const height = async (testId: string) =>
          (await page.getByTestId(testId).boundingBox())?.height ?? 0
        expect(
          Math.abs((await height('rate-no-footer')) - (await height('conversations')))
        ).toBeLessThanOrEqual(1)
        expect(await height('rate-bare')).toBeGreaterThan((await height('conversations')) + 8)
      })

      await test.step('APP-PAGES-KPI-040: a $t: caption is read in the page language', async () => {
        await startServerWithSchema(frenchCaptionApp, { freshDatabase: true })
        await executeQuery(REPLY_RATE_SEED)
        await createAuthenticatedMember({ email: 'nadia@prospecting.example' })
        await page.goto('/prospection')
        const tile = page.getByTestId('taux-de-reponse')
        await expect(tile.locator('[data-slot="card-footer"]')).toHaveText(
          '3 réponses sur 8 contacts'
        )
        await expect(tile).not.toContainText('$t:')
      })

      await test.step('APP-PAGES-KPI-041 + APP-PAGES-KPI-042: a view-bound ratio counts the whole view, an empty view shows the dash over 0 / 0', async () => {
        await startServerWithSchema(viewBoundRateApp, { freshDatabase: true })
        await executeQuery(VIEW_SEED)
        await createAuthenticatedMember({ email: 'nadia@prospecting.example' })
        await page.goto('/prospecting')
        const tile = page.getByTestId('view-rate')
        await expect(tile.locator('[data-role="kpi-value"]')).toHaveText('20%')
        await expect(tile.locator('[data-slot="card-footer"]')).toHaveText(
          '30 replied out of 150 contacted'
        )
        const empty = page.getByTestId('empty-view-rate')
        await expect(empty.locator('[data-role="kpi-value"]')).toHaveText('—')
        await expect(empty.locator('[data-slot="card-footer"]')).toHaveText('0 / 0')
        await expect(empty).not.toContainText('NaN')
      })
    }
  )
})
