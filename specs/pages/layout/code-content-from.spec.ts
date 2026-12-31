/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for `code.contentFrom` — folding a system endpoint's rows into ONE
 * code block's content.
 *
 * Source story: docs/user-stories/as-developer/pages/layout/code-content-from.md
 * Source: src/domain/models/app/pages/components/component-types/content/code-content-from.ts
 * Source: src/presentation/render/page/page-row-scope-resolver.ts — `applyRowScopedPasses`
 *         runs the fold after `expandSystemRowTemplates` and BEFORE
 *         `resolvePageCodeHighlights` (still called from `render-page.tsx`)
 * Source: src/presentation/api/runtime/page-endpoint-readers.ts — the
 *         in-process reader whose identity the fold borrows
 *
 * The resolver pass is `code-content-fold-resolver.ts`, which runs between the
 * system row-template expansion and the Shiki highlight pass.
 *
 * ─── WHY A ROW TEMPLATE CANNOT SERVE THIS ───────────────────────────────────
 *
 * `expandDataSourceChildren` wraps each row's clone in a SYNTHESIZED
 * `{ type: 'li' }`, which inside a `<pre>` is invalid markup rendering as a
 * bulleted list wearing a code frame. And `resolvePageCodeHighlights` reads
 * `component.content` alone, so a children-based block loses Shiki attribution
 * and the copy affordance starts resolving list items as its payload. `-002` is
 * the spec that pins both consequences, and it is what makes this a field rather
 * than a documentation note telling authors to use `children`.
 *
 * ─── WHY NOT AN ENDPOINT THAT PUBLISHES THE JOINED STRING ───────────────────
 *
 * DEC-117. A rendered string in an `/api/admin/*` payload freezes the page's
 * own prose and whitespace into a published OpenAPI contract, and forecloses
 * translating a line the page wrote.
 *
 * ─── THE ENDPOINTS THESE SPECS BIND ─────────────────────────────────────────
 *
 * `/api/admin/roles` needs no seeding and returns one row per role the app
 * knows — the same envelope the shipped `select` option source and the system
 * row template both already read. `/api/admin/env` on an app declaring no `env`
 * block is the zero-rows case, which is the ORDINARY configuration rather than
 * a contrived one. `/api/tables/probe/records` is the only binding whose row
 * values a caller controls, which is what `-007` needs.
 */

const ADMIN = { email: 'admin@example.com', password: 'AdminPass123!', name: 'Docs Admin' }

/**
 * One `code` block per behaviour under test, each on its own page so a failure
 * names the behaviour rather than "the docs page".
 *
 * The app declares NO `env` block on purpose: that is what makes
 * `/api/admin/env` a zero-rows endpoint for the empty-result pages.
 */
const foldApp = {
  name: 'code-content-from-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      name: 'probe',
      fields: [
        { name: 'label', type: 'single-line-text' },
        { name: 'rank', type: 'single-line-text' },
      ],
    },
  ],
  pages: [
    {
      id: 'roles-fold',
      name: 'roles-fold',
      path: '/roles-fold',
      meta: { lang: 'en-US', title: 'Roles fold' },
      components: [
        {
          type: 'code',
          props: { language: 'http', 'data-testid': 'roles-fold' },
          contentFrom: {
            endpoint: '/api/admin/roles',
            rowsKey: 'roles',
            template: 'GET /api/roles/$record.name',
            empty: 'GET /api/roles/{role}',
          },
        },
      ],
    },
    {
      id: 'inline-fold',
      name: 'inline-fold',
      path: '/inline-fold',
      meta: { lang: 'en-US', title: 'Inline fold' },
      components: [
        {
          type: 'code',
          props: { language: 'bash', 'data-testid': 'inline-fold' },
          contentFrom: {
            endpoint: '/api/admin/roles',
            rowsKey: 'roles',
            template: '$record.name',
            separator: ', ',
          },
        },
      ],
    },
    {
      id: 'empty-fold',
      name: 'empty-fold',
      path: '/empty-fold',
      meta: { lang: 'en-US', title: 'Empty fold' },
      components: [
        {
          type: 'code',
          props: { language: 'bash', 'data-testid': 'empty-fold' },
          contentFrom: {
            endpoint: '/api/admin/env',
            rowsKey: 'variables',
            template: 'export $record.key=…',
            empty: '# This app declares no environment variables.',
          },
        },
      ],
    },
    {
      id: 'silent-fold',
      name: 'silent-fold',
      path: '/silent-fold',
      meta: { lang: 'en-US', title: 'Silent fold' },
      components: [
        {
          type: 'code',
          props: { language: 'bash', 'data-testid': 'silent-fold' },
          contentFrom: {
            endpoint: '/api/admin/env',
            rowsKey: 'variables',
            template: 'export $record.key=…',
          },
        },
      ],
    },
    {
      id: 'record-fold',
      name: 'record-fold',
      path: '/record-fold',
      meta: { lang: 'en-US', title: 'Record fold' },
      components: [
        {
          type: 'code',
          props: { language: 'bash', 'data-testid': 'record-fold' },
          contentFrom: {
            endpoint: '/api/tables/probe/records',
            rowsKey: 'records',
            template: '# $record.label',
          },
        },
      ],
    },
    {
      id: 'narrowed-fold',
      name: 'narrowed-fold',
      path: '/narrowed-fold',
      meta: { lang: 'en-US', title: 'Narrowed fold' },
      components: [
        {
          type: 'code',
          props: { language: 'bash', 'data-testid': 'narrowed-fold' },
          contentFrom: {
            endpoint: '/api/tables/probe/records',
            rowsKey: 'records',
            query: { limit: 1 },
            template: '# $record.rank',
          },
        },
      ],
    },
  ],
} as const

/** A zero-rows fold whose fallback line is a `$t:` key, on an English and a French page. */
const translatedEnvBlock = {
  type: 'code',
  props: { language: 'bash', 'data-testid': 'env-fold' },
  contentFrom: {
    endpoint: '/api/admin/env',
    rowsKey: 'variables',
    template: 'export $record.key=…',
    empty: '$t:snippets.noEnv',
  },
} as const

const translatedFoldApp = {
  name: 'translated-fold-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  languages: {
    default: 'en',
    supported: [
      { code: 'en', locale: 'en-US', label: 'English' },
      { code: 'fr', locale: 'fr-FR', label: 'Français' },
    ],
    translations: {
      en: { 'snippets.noEnv': '# This app declares no environment variables.' },
      fr: {
        'snippets.noEnv': '# Cette application ne déclare aucune variable d’environnement.',
      },
    },
  },
  pages: [
    {
      id: 'env-en',
      name: 'env-en',
      path: '/env',
      meta: { lang: 'en', title: 'Environment' },
      components: [translatedEnvBlock],
    },
    {
      id: 'env-fr',
      name: 'env-fr',
      path: '/environnement',
      meta: { lang: 'fr', title: 'Environnement' },
      components: [translatedEnvBlock],
    },
  ],
} as const

/**
 * A team page folding a table only signed-in readers may read. The page itself
 * is public: what it shows depends on who reads it, which is what -010 and -011
 * pin, with the page cache on so a shared copy would be noticed.
 */
const teamNotesApp = {
  name: 'team-notes-app',
  auth: { strategies: [{ type: 'emailAndPassword' }], apiKeys: true },
  tables: [
    {
      name: 'notes',
      fields: [{ name: 'title', type: 'single-line-text' }],
      permissions: { read: 'authenticated', create: 'authenticated' },
    },
  ],
  pages: [
    {
      id: 'team-notes',
      name: 'team-notes',
      path: '/team-notes',
      meta: { lang: 'en-US', title: 'Team notes' },
      components: [
        {
          type: 'code',
          props: { language: 'bash', 'data-testid': 'team-notes' },
          contentFrom: {
            endpoint: '/api/tables/notes/records',
            rowsKey: 'records',
            template: '# $record.title',
            empty: '# No notes to show.',
          },
        },
      ],
    },
  ],
} as const

const PAGE_CACHE_ON = { env: { ECO_PAGE_CACHE: 'on' } } as const

test.describe('US-PAGES-LAYOUT-CODE-CONTENT-FROM: code blocks composed from an endpoint rows', () => {
  test(
    'APP-PAGES-CONTENT-FROM-001: a code block renders one templated line per row, all in a single block',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: a code block folding the roles endpoint, admin signed in
      await startServerWithSchema(foldApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the page is served
      await page.goto('/roles-fold')

      // THEN: every row contributed its own line, substituted from that row
      const block = page.getByTestId('roles-fold')
      await expect(block).toContainText('GET /api/roles/admin')
      await expect(block).toContainText('GET /api/roles/member')
      await expect(block).toContainText('GET /api/roles/viewer')

      // AND: they are ONE block, not one block per row. That is the entire
      // point of the field: an operator copies one runnable artifact.
      await expect(page.getByTestId('roles-fold')).toHaveCount(1)

      // AND: the fold really substituted rather than shipping the template. A
      // literal `$record.name` reaching a block an operator pastes into a shell
      // is the failure this field exists to prevent.
      expect(await page.content()).not.toContain('$record.name')

      // AND: the synthesized `<li>` a row template would have emitted is absent.
      // Inside a `<pre>` it is invalid markup and renders as a bulleted list
      // wearing a code frame — the reason a row template cannot serve this.
      await expect(block.locator('li')).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-CONTENT-FROM-002: the composed block is syntax-highlighted and carries the copy affordance',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: the same folded block, declared `language: http`
      await startServerWithSchema(foldApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the page is served
      await page.goto('/roles-fold')

      // POSITIVE CONTROL: the fold produced content at all. Without it the two
      // assertions below could pass over an empty but well-chromed block.
      await expect(page.getByTestId('roles-fold')).toContainText('GET /api/roles/admin')

      // THEN: the block was highlighted. The pre-pass reads `component.content`,
      // so this is the assertion that pins the ORDERING — the fold must have
      // produced content before the highlighter looked, which a children-based
      // workaround could never satisfy.
      await expect(page.getByTestId('roles-fold').locator('code span').first()).toBeVisible()

      // AND: it carries the copy affordance every first-class code block has,
      // covering all of the composed lines at once
      await expect(page.getByRole('button', { name: /copy/i }).first()).toBeVisible()
    }
  )

  test(
    'APP-PAGES-CONTENT-FROM-003: an endpoint returning no rows renders the declared empty content',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: a block bound to the env endpoint on an app declaring NO env
      // block — the ordinary configuration, not a contrived one
      await startServerWithSchema(foldApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the page is served
      await page.goto('/empty-fold')

      // THEN: the author's fallback, which is where the copy for an empty
      // result belongs — the endpoint answers with an empty array and never a
      // sentence (DEC-117)
      await expect(page.getByTestId('empty-fold')).toContainText(
        'This app declares no environment variables.'
      )

      // AND: never the template. This is the assertion that separates "renders
      // the fallback" from "renders nothing and happens to look right".
      expect(await page.content()).not.toContain('export $record.key')
    }
  )

  test(
    'APP-PAGES-CONTENT-FROM-004: an empty result with no declared fallback renders an empty block, leaking no $record token',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: the same zero-rows binding with NO `empty` declared
      await startServerWithSchema(foldApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the page is served
      await page.goto('/silent-fold')

      // POSITIVE CONTROL: the block itself still rendered. Otherwise "no token
      // leaked" would pass just as well against a page that failed to render.
      await expect(page.getByTestId('silent-fold')).toBeAttached()

      // THEN: it holds nothing. Silence is the right answer where the author
      // declared no fallback — and it must not be the template, because the
      // shared expansion's own behaviour on an empty record set is to leave
      // children UNTOUCHED, which for a fold would ship `$record.key` verbatim.
      await expect(page.getByTestId('silent-fold')).toHaveText('')
      expect(await page.content()).not.toContain('$record.key')
    }
  )

  test(
    'APP-PAGES-CONTENT-FROM-005: lines join on a newline by default, and on the declared separator when one is given',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: two blocks over the same endpoint — one taking the default
      // separator, one declaring an inline `", "`
      await startServerWithSchema(foldApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the default-separator page is served
      await page.goto('/roles-fold')

      // THEN: one line per row. A code block is line-per-row in every case this
      // field was designed for, which is why the default is a newline rather
      // than an empty string.
      const lines = (await page.getByTestId('roles-fold').innerText()).trim().split('\n')
      expect(lines.length).toBeGreaterThanOrEqual(3)
      expect(lines[0]?.trim()).toBe('GET /api/roles/admin')

      // WHEN: the inline-separator page is served
      await page.goto('/inline-fold')

      // THEN: one line holding every row, joined by the declared separator —
      // the SAME rows the default-separator block put on lines of their own.
      //
      // Asserted as that equality rather than against a literal pair, because
      // `/api/admin/roles` answers with the whole catalogue and not only the
      // three built-ins: the admin-tier names sit between `admin` and `member`
      // (`system-rows-template.spec.ts` asserts membership and never adjacency for exactly this
      // reason). The equality is also the stronger check — a separator that was DROPPED would fail
      // the line count, and one applied to the wrong row set would fail the comparison.
      const inline = (await page.getByTestId('inline-fold').innerText()).trim()
      expect(inline.split('\n')).toHaveLength(1)
      expect(inline.split(', ')).toEqual(
        lines.map((line) => line.trim().replace('GET /api/roles/', ''))
      )
    }
  )

  test(
    'APP-PAGES-CONTENT-FROM-006: the rows are read on the CALLER credentials, so a visitor who may not see the endpoint gets no rows',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: the roles fold, and NOBODY signed in. `/api/admin/roles` answers
      // an anonymous caller with 404.
      await startServerWithSchema(foldApp, { adminBootstrap: ADMIN })

      // WHEN: an anonymous visitor opens the page
      await page.goto('/roles-fold')

      // THEN: the fold yields nothing and falls back — never the rows. A read
      // on the SERVER's own authority would hand every visitor whatever the
      // endpoint shows an administrator (rule S1), and this page is public.
      await expect(page.getByTestId('roles-fold')).not.toContainText('GET /api/roles/admin')
      await expect(page.getByTestId('roles-fold')).toContainText('GET /api/roles/{role}')

      // POSITIVE CONTROL: the SAME page, same binding, shows the rows once the
      // caller may see them. Without this the assertion above would be
      // satisfied by a fold that is simply broken.
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/roles-fold')
      await expect(page.getByTestId('roles-fold')).toContainText('GET /api/roles/admin')
    }
  )

  test(
    'APP-PAGES-CONTENT-FROM-007: a row value beginning with < renders as text, never as markup',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: a record whose value is markup an attacker would plant through
      // whatever ordinary write path the app exposes
      await startServerWithSchema(foldApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const created = await page.request.post('/api/tables/probe/records', {
        data: { label: '<img src=x onerror="window.__xssFired = true">', rank: 'one' },
      })
      expect(created.status()).toBe(201)

      // WHEN: the folding page is served
      await page.goto('/record-fold')

      // THEN: the value is TEXT. Content substitution decides between React
      // children and the raw-HTML sink by testing whether the string starts with
      // `<`, and a row value never makes that choice.
      await expect(page.getByTestId('record-fold')).toContainText('<img src=x')
      await expect(page.getByTestId('record-fold').locator('img')).toHaveCount(0)
      expect(await page.evaluate(() => (window as { __xssFired?: boolean }).__xssFired)).toBe(
        undefined
      )
    }
  )

  test(
    'APP-PAGES-CONTENT-FROM-008: static query params narrow which rows the block folds',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: two records, and a block declaring `query: { limit: 1 }`
      await startServerWithSchema(foldApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.request.post('/api/tables/probe/records', { data: { label: 'a', rank: 'one' } })
      await page.request.post('/api/tables/probe/records', { data: { label: 'b', rank: 'two' } })

      // WHEN: the unnarrowed page is served — the positive control that both
      // records exist and both would otherwise fold
      await page.goto('/record-fold')
      await expect(page.getByTestId('record-fold')).toContainText('# a')
      await expect(page.getByTestId('record-fold')).toContainText('# b')

      // WHEN: the narrowed page is served
      await page.goto('/narrowed-fold')

      // THEN: one line. A `query` that reached the request would narrow; one
      // that was dropped would fold both rows and look identical to a working
      // binding, which is exactly why the control above is not optional.
      const narrowed = (await page.getByTestId('narrowed-fold').innerText()).trim()
      expect(narrowed.split('\n')).toHaveLength(1)
      expect(narrowed).toBe('# one')
    }
  )

  test(
    'APP-PAGES-CONTENT-FROM-009: an empty fallback that is a $t: key reads that key in the page language',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a zero-rows binding whose fallback line is a translation key,
      // published on an English page and on a French one
      await startServerWithSchema(translatedFoldApp)

      // WHEN: the English page is served
      await page.goto('/env')

      // THEN: the fallback is the English sentence, never the raw key
      await expect(page.getByTestId('env-fold')).toHaveText(
        '# This app declares no environment variables.'
      )

      // WHEN: the French page is served
      await page.goto('/environnement')

      // THEN: the same key reads in French
      await expect(page.getByTestId('env-fold')).toHaveText(
        '# Cette application ne déclare aucune variable d’environnement.'
      )
      expect(await page.content()).not.toContain('$t:snippets.noEnv')
    }
  )

  test(
    "APP-PAGES-CONTENT-FROM-010: a visitor's copy of the page never shows rows only a signed-in reader may see, also right after a signed-in reader or an API client opened it",
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, browser, startServerWithSchema, signIn, createApiKeyAuth }) => {
      // GIVEN: a public page folding a table only signed-in readers may read,
      // the page cache on, and one note written by the administrator
      await startServerWithSchema(teamNotesApp, { adminBootstrap: ADMIN, ...PAGE_CACHE_ON })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const created = await page.request.post('/api/tables/notes/records', {
        data: { title: 'Quarterly salary review' },
      })
      expect(created.status()).toBe(201)

      // WHEN: the signed-in administrator opens the page
      await page.goto('/team-notes')

      // THEN: she sees the note (the positive control for every absence below)
      await expect(page.getByTestId('team-notes')).toContainText('# Quarterly salary review')

      // WHEN: a visitor opens the same page right after her
      const visitorContext = await browser.newContext({ baseURL: new URL(page.url()).origin })
      try {
        const visitor = await visitorContext.newPage()
        await visitor.goto('/team-notes')

        // THEN: the visitor gets the fallback, never her note
        await expect(visitor.getByTestId('team-notes')).toContainText('# No notes to show.')
        await expect(visitor.getByTestId('team-notes')).not.toContainText('Quarterly salary review')

        // WHEN: a script calling with the administrator's API key opens the page
        const { headers } = await createApiKeyAuth({ name: 'reporting-script' })
        const fromScript = await visitorContext.request.get('/team-notes', { headers })
        expect(fromScript.status()).toBe(200)

        // THEN: the script's answer is private to it, never a shared copy
        expect(fromScript.headers()['cache-control']).toBe('private, no-cache')

        // AND: a visitor opens it again
        await visitor.goto('/team-notes')

        // THEN: the visitor still gets the fallback, never the note
        await expect(visitor.getByTestId('team-notes')).toContainText('# No notes to show.')
        await expect(visitor.getByTestId('team-notes')).not.toContainText('Quarterly salary review')
      } finally {
        await visitorContext.close()
      }
    }
  )

  test(
    'APP-PAGES-CONTENT-FROM-011: a page whose text comes from an endpoint is drawn afresh for each reader',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, browser, startServerWithSchema, signIn }) => {
      // GIVEN: the same team page, the page cache on, opened once by the
      // signed-in administrator after she wrote a note
      await startServerWithSchema(teamNotesApp, { adminBootstrap: ADMIN, ...PAGE_CACHE_ON })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.request.post('/api/tables/notes/records', { data: { title: 'Office move' } })
      await page.goto('/team-notes')
      await expect(page.getByTestId('team-notes')).toContainText('# Office move')

      // WHEN: a visitor opens the page twice
      const visitorContext = await browser.newContext({ baseURL: new URL(page.url()).origin })
      try {
        const first = await visitorContext.request.get('/team-notes')
        const second = await visitorContext.request.get('/team-notes')

        // THEN: each visit is drawn for its reader, never served from a shared
        // copy, and a browser or proxy is told to ask again every time
        for (const visit of [first, second]) {
          expect(visit.status()).toBe(200)
          expect(visit.headers()['x-render-cache']).toBe('bypass')
          expect(visit.headers()['cache-control']).toBe('public, no-cache')
          expect(await visit.text()).not.toContain('Office move')
        }

        // AND: the administrator's own next visit shows a note she adds now
        await page.request.post('/api/tables/notes/records', { data: { title: 'Fire drill' } })
        await page.goto('/team-notes')
        await expect(page.getByTestId('team-notes')).toContainText('# Fire drill')
      } finally {
        await visitorContext.close()
      }
    }
  )

  test(
    'APP-PAGES-CONTENT-FROM-REGRESSION: an author composes one runnable block from an endpoint, and it degrades honestly for a reader who may not see it',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, browser, startServerWithSchema, signIn, createApiKeyAuth }) => {
      await test.step('APP-PAGES-CONTENT-FROM-006: an anonymous visitor gets the fallback, never the rows', async () => {
        await startServerWithSchema(foldApp, { adminBootstrap: ADMIN })
        await page.goto('/roles-fold')
        await expect(page.getByTestId('roles-fold')).toContainText('GET /api/roles/{role}')
        await expect(page.getByTestId('roles-fold')).not.toContainText('GET /api/roles/admin')
      })

      await test.step('APP-PAGES-CONTENT-FROM-001: signed in, one line per row lands in a single block', async () => {
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await page.goto('/roles-fold')
        const block = page.getByTestId('roles-fold')
        await expect(block).toContainText('GET /api/roles/admin')
        await expect(block).toContainText('GET /api/roles/viewer')
        await expect(block.locator('li')).toHaveCount(0)
        expect(await page.content()).not.toContain('$record.name')
      })

      await test.step('APP-PAGES-CONTENT-FROM-002: the composed block is highlighted and copyable', async () => {
        await expect(page.getByTestId('roles-fold').locator('code span').first()).toBeVisible()
        await expect(page.getByRole('button', { name: /copy/i }).first()).toBeVisible()
      })

      await test.step('APP-PAGES-CONTENT-FROM-005: an inline separator folds the same rows onto one line', async () => {
        const lines = (await page.getByTestId('roles-fold').innerText()).trim().split('\n')
        await page.goto('/inline-fold')
        const inline = (await page.getByTestId('inline-fold').innerText()).trim()
        expect(inline.split('\n')).toHaveLength(1)
        expect(inline.split(', ')).toEqual(
          lines.map((line) => line.trim().replace('GET /api/roles/', ''))
        )
      })

      await test.step('APP-PAGES-CONTENT-FROM-003 + APP-PAGES-CONTENT-FROM-004: a zero-row endpoint renders the fallback, or nothing, but never the template', async () => {
        await page.goto('/empty-fold')
        await expect(page.getByTestId('empty-fold')).toContainText('declares no environment')
        await page.goto('/silent-fold')
        await expect(page.getByTestId('silent-fold')).toHaveText('')
        expect(await page.content()).not.toContain('$record.key')
      })

      await test.step('APP-PAGES-CONTENT-FROM-007 + APP-PAGES-CONTENT-FROM-008: record values render as text, and a static query narrows the fold', async () => {
        await page.request.post('/api/tables/probe/records', {
          data: { label: '<img src=x onerror="window.__xssFired = true">', rank: 'one' },
        })
        await page.request.post('/api/tables/probe/records', { data: { label: 'b', rank: 'two' } })
        await page.goto('/record-fold')
        await expect(page.getByTestId('record-fold').locator('img')).toHaveCount(0)
        await page.goto('/narrowed-fold')
        expect(
          (await page.getByTestId('narrowed-fold').innerText()).trim().split('\n')
        ).toHaveLength(1)
      })

      await test.step('APP-PAGES-CONTENT-FROM-009: an empty fallback that is a $t: key reads that key in the page language', async () => {
        await startServerWithSchema(translatedFoldApp, { freshDatabase: true })
        await page.goto('/env')
        await expect(page.getByTestId('env-fold')).toHaveText(
          '# This app declares no environment variables.'
        )
        await page.goto('/environnement')
        await expect(page.getByTestId('env-fold')).toHaveText(
          '# Cette application ne déclare aucune variable d’environnement.'
        )
      })

      await test.step("APP-PAGES-CONTENT-FROM-010: a visitor's copy of the page never shows rows only a signed-in reader may see, also right after a signed-in reader or an API client opened it", async () => {
        await startServerWithSchema(teamNotesApp, {
          adminBootstrap: ADMIN,
          freshDatabase: true,
          ...PAGE_CACHE_ON,
        })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await page.request.post('/api/tables/notes/records', {
          data: { title: 'Quarterly salary review' },
        })
        await page.goto('/team-notes')
        await expect(page.getByTestId('team-notes')).toContainText('# Quarterly salary review')
      })

      const visitorContext = await browser.newContext({ baseURL: new URL(page.url()).origin })
      try {
        await test.step('APP-PAGES-CONTENT-FROM-010: the visitor after her, and after her API client, sees no note', async () => {
          const visitor = await visitorContext.newPage()
          await visitor.goto('/team-notes')
          await expect(visitor.getByTestId('team-notes')).toContainText('# No notes to show.')
          const { headers } = await createApiKeyAuth({ name: 'reporting-script' })
          const fromScript = await visitorContext.request.get('/team-notes', { headers })
          expect(fromScript.headers()['cache-control']).toBe('private, no-cache')
          await visitor.goto('/team-notes')
          await expect(visitor.getByTestId('team-notes')).not.toContainText(
            'Quarterly salary review'
          )
        })

        await test.step('APP-PAGES-CONTENT-FROM-011: a page whose text comes from an endpoint is drawn afresh for each reader', async () => {
          for (let visit = 0; visit < 2; visit += 1) {
            const answer = await visitorContext.request.get('/team-notes')
            expect(answer.headers()['x-render-cache']).toBe('bypass')
            expect(answer.headers()['cache-control']).toBe('public, no-cache')
          }
        })
      } finally {
        await visitorContext.close()
      }
    }
  )
})
