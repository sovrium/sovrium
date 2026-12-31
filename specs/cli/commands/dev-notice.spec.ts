/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

/**
 * E2E Tests for the dev-mode notice
 *
 * User Story: US-CLI-COMMANDS-DEV-NOTICE
 * Source: docs/user-stories/as-developer/cli/commands/dev-notice.md
 *
 * Dev mode is the small persistent panel fixed bottom-left that tells whoever
 * opens the app that it runs in development mode, that its data is disposable,
 * which account to sign in with, and where to read more. `sovrium dev` turns
 * it on for every run and fills every variable itself; a hosted demo turns it
 * on through the same variables at deploy time.
 *
 * It is gated ENTIRELY by env vars (`SOVRIUM_DEV_*`) and has no AppSchema
 * surface: the panel describes the environment an app runs in, not the app,
 * so a config-baked panel would ship "sign in with this pair" into every
 * production app built from the same config.
 *
 * Beyond the panel itself, 013 covers the boot warning on a public origin, 014
 * `SOVRIUM_DEV_PUBLIC=on`, which silences it and keeps the instance out of search indexes, and 015
 * that without it nothing changes. `SOVRIUM_DEMO_*` is not read.
 *
 * Implementation contract these specs assume (mirrors `sovrium-badge.tsx`):
 * - Pure SSR `<details data-testid="dev-notice">`, no island, no hydration.
 * - `open` by default; collapse/expand via the native `<summary>` control.
 * - Fixed `bottom-3 left-3 z-40 print:hidden` — the badge holds bottom-RIGHT,
 *   so the two never collide.
 * - Title takes the optional `SOVRIUM_DEV_NAME` (`CRM — development` /
 *   `CRM — développement`) and falls back to `Dev mode` / `Mode dev` when
 *   unset. The body states the mode and that the data is disposable; it names
 *   no reset cadence (that belongs on the page `SOVRIUM_DEV_URL` links to).
 * - Every text element in the panel renders at 14px (`text-sm`, shadcn/ui's small text, DEC-1689
 *   point 9); the body `<p>` must not inherit the CSS base layer's own paragraph size.
 * - Credentials block `data-testid="dev-notice-credentials"` rendered only
 *   when BOTH display vars are set; CTA link `data-testid="dev-notice-cta"`
 *   rendered only when `SOVRIUM_DEV_URL` is set.
 * - Prefill button `data-testid="dev-notice-prefill"` rendered INSIDE the
 *   credentials block, initially `hidden`. A small inline SSR `<script>` (the
 *   ONE deliberate, scoped exception to the zero-JS rule) unhides it only on a
 *   page carrying `form[data-action-type="auth"]` with `input[name="email"]`
 *   and `input[name="password"]`. Clicking it sets both inputs from the
 *   button's `data-dev-email`/`data-dev-password`, dispatches bubbling
 *   `input`+`change`, and focuses the submit button — FILL ONLY, never submits.
 * - Injected at every surface the badge is injected at, and excluded from
 *   `/_admin` exactly as the badge is.
 * - With dev mode on and credentials set, a boot whose public origin is not a
 *   loopback host prints one `⚠` banner line naming the exposed email —
 *   unless `SOVRIUM_DEV_PUBLIC=on` acknowledges the public address on purpose,
 *   which silences that line and keeps the instance out of search indexes
 *   (`X-Robots-Tag: noindex`, a `noindex` robots meta, `/robots.txt`
 *   disallowing everything) (014). Without it none of that appears (015).
 *
 * Env-injection note for implementers
 * -----------------------------------
 * `startServerWithSchema(schema, { env })` forwards env vars to the spawned CLI
 * server, which inherits EVERY `SOVRIUM_*` variable from the parent shell — a
 * developer with `SOVRIUM_DEV_MODE` (or `SOVRIUM_DEV_NAME`) exported would leak
 * it into every spec here. Specs asserting absence pass `SOVRIUM_DEV_MODE: ''`
 * explicitly, and the name-fallback spec passes `SOVRIUM_DEV_NAME: ''`:
 * `isDevModeEnabled` and the name resolver treat the empty string as unset
 * precisely so this neutralization works.
 *
 * Test Organization:
 * 1. @spec tests - One per acceptance criterion (15 tests)
 * 2. @regression test - ONE consolidated workflow test
 */

/** The app name `sovrium dev` writes into `SOVRIUM_DEV_NAME` (here, the template's name). */
const DEV_NAME = 'CRM'
/** The sign-in pair `sovrium dev` prints and shows for an app named `crm`. */
const DEV_EMAIL = 'admin@crm.local'
const DEV_PASSWORD = 'sovrium-dev-password'
/** Where the panel's "Learn more" link points. */
const DEV_URL = 'https://sovrium.com/docs/cli-api/cli-dev'

/** Dev mode with every variable set, as `sovrium dev` sets them for an app with `auth`. */
const DEV_ENV_FULL = {
  SOVRIUM_DEV_MODE: 'on',
  SOVRIUM_DEV_NAME: DEV_NAME,
  SOVRIUM_DEV_URL: DEV_URL,
  SOVRIUM_DEV_EMAIL: DEV_EMAIL,
  SOVRIUM_DEV_PASSWORD: DEV_PASSWORD,
} as const

/** English copy, per the user story copy table. */
const EN_SUMMARY = 'Dev'

/** The robots meta a page kept out of search indexes carries. */
const NOINDEX_META = /<meta name="robots" content="noindex[^"]*"/
/**
 * Whether `/robots.txt` closes the whole site to every crawler: the group that
 * names `User-agent: *` carries `Disallow: /`. Only that group counts — the
 * default file already disallows a few AI-training crawlers by name.
 */
const closesSiteToEveryCrawler = (robotsText: string): boolean =>
  robotsText
    .split(/\n\s*\n/)
    .filter((group) => /^User-agent:\s*\*\s*$/m.test(group))
    .some((group) => /^Disallow:\s*\/\s*$/m.test(group))
/** Title when `SOVRIUM_DEV_NAME` is set — the name takes the title slot. */
const EN_TITLE_NAMED = `${DEV_NAME} — development` // 'CRM — development'
/** Title when `SOVRIUM_DEV_NAME` is unset. */
const EN_TITLE_FALLBACK = 'Dev mode'
const EN_BODY = 'Development mode. Data on this instance is disposable.'
const EN_CREDENTIALS_LABEL = 'Sign in with'
/** The prefill-button label (inside the credentials block). */
const EN_PREFILL = 'Fill sign-in form'
const EN_CTA = 'Learn more →'

/** French copy, per the user story copy table. */
const FR_SUMMARY = 'Dev'
const FR_TITLE_NAMED = `${DEV_NAME} — développement` // 'CRM — développement'
const FR_TITLE_FALLBACK = 'Mode dev'
const FR_BODY = 'Mode développement. Les données de cette instance sont jetables.'
const FR_CREDENTIALS_LABEL = 'Connexion'
const FR_CTA = 'En savoir plus →'

/** Bilingual page config reused by the locale specs. */
const bilingualLanguages = {
  default: 'en',
  supported: [
    { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
    { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
    { code: 'de', locale: 'de-DE', label: 'Deutsch', direction: 'ltr' },
  ],
} as const

const leadsTable = {
  id: 1,
  name: 'leads',
  fields: [
    { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
    { id: 2, name: 'email', type: 'email' as const, required: true },
  ],
}

// ============================================================================
// SPECIFICATION TESTS (@spec)
// ============================================================================

test(
  'CLI-COMMANDS-DEV-NOTICE-001: should render the notice expanded bottom-left when SOVRIUM_DEV_MODE is enabled',
  { tag: ['@spec', '@domain:cli'] },
  async ({ page, startServerWithSchema }) => {
    // GIVEN: an instance booted in dev mode with every variable set
    await startServerWithSchema(
      { name: 'dev-notice-app' },
      { useDatabase: false, env: { ...DEV_ENV_FULL } }
    )

    // WHEN: a visitor lands on the homepage
    await page.goto('/')

    // THEN: the notice is a native disclosure element, visible and expanded
    const notice = page.getByTestId('dev-notice')
    await expect(notice).toBeVisible()
    expect(await notice.evaluate((el) => el.tagName.toLowerCase())).toBe('details')
    await expect(notice).toHaveAttribute('open', '')

    // THEN: it states what the instance is (the display name takes the title)
    // and that its data is disposable
    await expect(notice).toContainText(EN_TITLE_NAMED)
    await expect(notice).toContainText(EN_BODY)

    // THEN: every text element renders at 14px, the panel's `text-sm` on the
    // engine's ladder (shadcn/ui's, DEC-1689 point 9). The CSS compiler's
    // base-layer paragraph rule must not override the panel's inherited size, or
    // the body paragraph renders larger than the title. Assert the computed size
    // on the body `<p>` directly.
    const body = notice.getByText(EN_BODY)
    expect(await body.evaluate((el) => window.getComputedStyle(el).fontSize)).toBe('14px')

    // THEN: it is pinned to the bottom-left of the viewport, clear of the
    // bottom-right badge, so the two chrome elements never overlap
    expect(await notice.evaluate((el) => window.getComputedStyle(el).position)).toBe('fixed')
    const box = await notice.boundingBox()
    const viewport = page.viewportSize()
    expect(box).not.toBeNull()
    expect(viewport).not.toBeNull()
    expect(box!.x).toBeLessThan(viewport!.width / 2)
    expect(box!.y + box!.height).toBeGreaterThan(viewport!.height / 2)
  }
)

test(
  'CLI-COMMANDS-DEV-NOTICE-002: should render nothing at all when SOVRIUM_DEV_MODE is unset',
  { tag: ['@spec', '@domain:cli'] },
  async ({ page, request, startServerWithSchema }) => {
    // GIVEN: an instance where the master switch is OFF but every display var
    // is populated — this is the shape a production app inherits if a project
    // ever committed the display values beside its config. The master
    // switch alone must gate everything.
    //
    // `SOVRIUM_DEV_MODE: ''` is passed explicitly rather than omitted:
    // `startCliServer` inherits every SOVRIUM_* var from the parent shell, so
    // omitting it would let a developer's exported value silently enable the
    // notice and turn this anti-leak assertion green for the wrong reason.
    await startServerWithSchema(
      { name: 'dev-notice-off-app' },
      {
        useDatabase: false,
        env: {
          SOVRIUM_DEV_MODE: '',
          SOVRIUM_DEV_URL: DEV_URL,
          SOVRIUM_DEV_EMAIL: DEV_EMAIL,
          SOVRIUM_DEV_PASSWORD: DEV_PASSWORD,
        },
      }
    )

    // WHEN: a visitor lands on the homepage
    await page.goto('/')

    // THEN: no notice element exists anywhere in the document
    await expect(page.getByTestId('dev-notice')).toHaveCount(0)
    await expect(page.getByTestId('dev-notice-credentials')).toHaveCount(0)
    await expect(page.getByTestId('dev-notice-cta')).toHaveCount(0)

    // THEN: the served HTML leaks no fragment of the notice — not the copy,
    // and critically not any display credential or URL. A production app
    // that never turned dev mode on must be indistinguishable from one that
    // never had this feature compiled in.
    const html = await (await request.get('/')).text()
    expect(html).not.toContain(EN_TITLE_FALLBACK)
    expect(html).not.toContain(EN_BODY)
    expect(html).not.toContain(EN_CREDENTIALS_LABEL)
    expect(html).not.toContain(DEV_EMAIL)
    expect(html).not.toContain(DEV_URL)
  }
)

test(
  'CLI-COMMANDS-DEV-NOTICE-003: should omit the credentials block when the display credentials are absent and render it when both are set',
  { tag: ['@spec', '@domain:cli'] },
  async ({ page, request, startServerWithSchema }) => {
    // GIVEN: an app without `auth` — `sovrium dev` sets no credential
    // pair for it, since there is no account to show
    await startServerWithSchema(
      { name: 'dev-no-credentials-app' },
      {
        useDatabase: false,
        env: {
          SOVRIUM_DEV_MODE: 'on',
          SOVRIUM_DEV_URL: 'https://sovrium.com/docs',
          SOVRIUM_DEV_EMAIL: '',
          SOVRIUM_DEV_PASSWORD: '',
        },
      }
    )

    // WHEN: a visitor lands on the homepage
    await page.goto('/')

    // THEN: the notice still renders — it degrades gracefully rather than
    // being suppressed, and no per-app special-casing is involved
    await expect(page.getByTestId('dev-notice')).toBeVisible()
    await expect(page.getByTestId('dev-notice')).toContainText(EN_BODY)

    // THEN: the credentials block is absent, along with its label
    await expect(page.getByTestId('dev-notice-credentials')).toHaveCount(0)
    const withoutCredentials = await (await request.get('/')).text()
    expect(withoutCredentials).not.toContain(EN_CREDENTIALS_LABEL)

    // GIVEN: the same instance rebooted with both display credentials set
    await startServerWithSchema(
      { name: 'dev-credentials-app' },
      { useDatabase: false, env: { ...DEV_ENV_FULL } }
    )

    // WHEN: a visitor lands on the homepage
    await page.goto('/')

    // THEN: the credentials block renders with the label and both values
    const credentials = page.getByTestId('dev-notice-credentials')
    await expect(credentials).toBeVisible()
    await expect(credentials).toContainText(EN_CREDENTIALS_LABEL)
    await expect(credentials).toContainText(DEV_EMAIL)
    await expect(credentials).toContainText(DEV_PASSWORD)
  }
)

test(
  'CLI-COMMANDS-DEV-NOTICE-004: should never source displayed credentials from the real AUTH_ADMIN bootstrap variables',
  { tag: ['@spec', '@domain:cli'] },
  async ({ page, request, startServerWithSchema }) => {
    // GIVEN: an instance with a REAL bootstrapped admin and the notice enabled,
    // but with the dev display vars deliberately unset. This is the scenario
    // the separate-variable design exists to make safe: an operator who enables
    // the notice on a production instance must not publish the admin password.
    const admin = {
      email: 'real-admin@production.example',
      password: 'CorrectHorseBatteryStaple!',
      name: 'Real Admin',
    }
    await startServerWithSchema(
      {
        name: 'dev-credential-isolation-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      },
      {
        adminBootstrap: admin,
        env: {
          SOVRIUM_DEV_MODE: 'on',
          SOVRIUM_DEV_URL: DEV_URL,
          SOVRIUM_DEV_EMAIL: '',
          SOVRIUM_DEV_PASSWORD: '',
        },
      }
    )

    // WHEN: a visitor lands on the homepage
    await page.goto('/')

    // THEN: the notice renders (the master switch is on)
    await expect(page.getByTestId('dev-notice')).toBeVisible()

    // THEN: there is no credentials block — the renderer does NOT fall back to
    // AUTH_ADMIN_* when the dev pair is missing
    await expect(page.getByTestId('dev-notice-credentials')).toHaveCount(0)

    // THEN: neither the real admin email nor the real admin password appears
    // anywhere in the served HTML
    const html = await (await request.get('/')).text()
    expect(html).not.toContain(admin.password)
    expect(html).not.toContain(admin.email)
  }
)

test(
  'CLI-COMMANDS-DEV-NOTICE-005: should point the call to action at SOVRIUM_DEV_URL and omit it when that variable is unset',
  { tag: ['@spec', '@domain:cli'] },
  async ({ page, startServerWithSchema }) => {
    // GIVEN: a dev-mode instance whose "Learn more" page is the dev-session article
    await startServerWithSchema(
      { name: 'dev-cta-app' },
      { useDatabase: false, env: { ...DEV_ENV_FULL } }
    )

    // WHEN: a visitor lands on the homepage
    await page.goto('/')

    // THEN: the call to action links to exactly the configured URL, so a
    // visitor can reach the explanation from any page
    const cta = page.getByTestId('dev-notice-cta')
    await expect(cta).toBeVisible()
    await expect(cta).toHaveAttribute('href', DEV_URL)
    await expect(cta).toHaveText(EN_CTA)

    // GIVEN: the same instance booted without a URL
    await startServerWithSchema(
      { name: 'dev-cta-absent-app' },
      {
        useDatabase: false,
        env: {
          SOVRIUM_DEV_MODE: 'on',
          SOVRIUM_DEV_URL: '',
          SOVRIUM_DEV_EMAIL: DEV_EMAIL,
          SOVRIUM_DEV_PASSWORD: DEV_PASSWORD,
        },
      }
    )

    // WHEN: a visitor lands on the homepage
    await page.goto('/')

    // THEN: the notice still renders, but with no dangling empty link
    await expect(page.getByTestId('dev-notice')).toBeVisible()
    await expect(page.getByTestId('dev-notice-cta')).toHaveCount(0)
  }
)

test(
  'CLI-COMMANDS-DEV-NOTICE-006: should collapse and re-expand through the native details control with zero client JavaScript',
  { tag: ['@spec', '@domain:cli'] },
  async ({ page, startServerWithSchema }) => {
    // GIVEN: a dev-mode instance with the notice enabled
    await startServerWithSchema(
      { name: 'dev-collapse-app' },
      { useDatabase: false, env: { ...DEV_ENV_FULL } }
    )

    // WHEN: a visitor lands on the homepage
    await page.goto('/')

    // THEN: the notice starts expanded with its full body readable
    //
    // Body visibility is asserted with toBeVisible/toBeHidden rather than
    // toContainText: with a pure-SSR `<details>` the panel is ALWAYS in the DOM
    // (that is the point — no client JS adds or removes it), and Playwright's
    // text matchers read full `textContent` including `display: none` subtrees.
    // A `not.toContainText` check could therefore only be satisfied by shipping
    // the client JavaScript this very test forbids.
    const notice = page.getByTestId('dev-notice')
    const body = notice.getByText(EN_BODY)
    await expect(notice).toHaveAttribute('open', '')
    await expect(body).toBeVisible()

    // THEN: it is a pure-SSR disclosure element, not a hydrated island — the
    // collapse behaviour ships no client JavaScript at all
    await expect(notice).not.toHaveAttribute('data-island')
    await expect(notice.locator('[data-island]')).toHaveCount(0)

    // WHEN: the visitor clicks the summary to get the notice out of the way
    const summary = notice.locator('summary')
    await expect(summary).toHaveText(EN_SUMMARY)
    await summary.click()

    // THEN: the panel collapses to its compact label and the body is hidden
    await expect(notice).not.toHaveAttribute('open', '')
    await expect(body).toBeHidden()
    await expect(summary).toBeVisible()

    // WHEN: the visitor re-opens it using the keyboard alone
    await summary.focus()
    await page.keyboard.press('Enter')

    // THEN: the panel expands again — the native element carries full keyboard
    // and screen-reader semantics without any authored ARIA
    await expect(notice).toHaveAttribute('open', '')
    await expect(body).toBeVisible()
  }
)

test(
  'CLI-COMMANDS-DEV-NOTICE-007: should render on app pages, standalone form pages, closed form pages, and the 404 fallback',
  { tag: ['@spec', '@domain:cli'] },
  async ({ page, startServerWithSchema }) => {
    // GIVEN: a dev-mode instance with an open form and a form whose window has not
    // opened yet — covering the four structurally distinct injection paths
    await startServerWithSchema(
      {
        name: 'dev-surfaces-app',
        tables: [
          {
            ...leadsTable,
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        forms: [
          {
            id: 1,
            name: 'signup',
            title: 'Join the waitlist',
            submitTo: { table: 'leads' },
            fields: [
              { kind: 'table-field', column: 'name', required: true },
              { kind: 'table-field', column: 'email', required: true },
            ],
          },
          {
            id: 2,
            name: 'launch',
            title: 'Product Launch RSVP',
            submitTo: { table: 'leads' },
            availability: { opensAt: '2099-01-01T00:00:00Z' },
            fields: [{ kind: 'table-field', column: 'email', required: true }],
          },
        ],
      },
      { env: { ...DEV_ENV_FULL } }
    )

    // WHEN: the visitor is on a normal app page (DynamicPage injection)
    await page.goto('/')
    // THEN: the notice renders
    await expect(page.getByTestId('dev-notice')).toBeVisible()

    // WHEN: the visitor opens a standalone form page (form-renderer injection)
    await page.goto('/forms/signup')
    // THEN: the notice renders on this high-distribution surface too
    await expect(page.getByTestId('dev-notice')).toBeVisible()
    await expect(page.getByTestId('dev-notice')).toContainText(EN_BODY)

    // WHEN: the visitor opens a form that has not opened yet
    // (form-closed-renderer injection — a separate hardcoded-lang document)
    await page.goto('/forms/launch')
    // THEN: the closed-form document carries the notice with English copy
    await expect(page.getByTestId('dev-notice')).toBeVisible()
    await expect(page.getByTestId('dev-notice')).toContainText(EN_TITLE_NAMED)

    // WHEN: the visitor hits a path that does not exist
    // (render-error-pages string-splice injection)
    await page.goto('/this-page-does-not-exist')
    // THEN: the static 404 fallback still carries the notice, so even a broken
    // shared link explains itself
    await expect(page.getByTestId('dev-notice')).toBeVisible()
    await expect(page.getByTestId('dev-notice-cta')).toHaveAttribute('href', DEV_URL)
  }
)

test(
  'CLI-COMMANDS-DEV-NOTICE-008: should never render on the /_admin operator console',
  { tag: ['@spec', '@domain:cli'] },
  async ({ page, startServerWithSchema, signIn }) => {
    // GIVEN: a dev-mode instance with auth, a bootstrapped admin, and the notice
    // explicitly enabled
    const admin = { email: 'admin@example.com', password: 'AdminPass123!', name: 'Site Admin' }
    await startServerWithSchema(
      {
        name: 'dev-admin-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [{ name: 'contacts', fields: [{ name: 'email', type: 'single-line-text' }] }],
      },
      { adminBootstrap: admin, env: { ...DEV_ENV_FULL } }
    )
    await signIn({ email: admin.email, password: admin.password })

    // WHEN: the operator visits an app page
    await page.goto('/')

    // THEN: the app surface carries the notice
    await expect(page.getByTestId('dev-notice')).toBeVisible()

    // WHEN: the operator opens the /_admin console
    await page.goto('/_admin')

    // THEN: the console shell renders, and it carries NO notice — an operator
    // working inside the console does not need to be told they are in dev mode,
    // and the console must stay free of end-user chrome
    await expect(page.getByTestId('admin-sidebar')).toBeVisible()
    await expect(page.getByTestId('dev-notice')).toHaveCount(0)
  }
)

test(
  'CLI-COMMANDS-DEV-NOTICE-009: should follow the page active locale and fall back to English for an unmapped locale',
  { tag: ['@spec', '@domain:cli'] },
  async ({ page, startServerWithSchema }) => {
    // GIVEN: a trilingual app in dev mode (en default, fr mapped, de unmapped in the
    // platform chrome label map)
    await startServerWithSchema(
      {
        name: 'dev-i18n-app',
        languages: bilingualLanguages,
        pages: [
          {
            name: 'home',
            path: '/',
            meta: { title: 'Home' },
            components: [
              {
                type: 'text',
                element: 'h1',
                content: 'Welcome',
                i18n: { fr: { content: 'Bienvenue' }, de: { content: 'Willkommen' } },
              },
            ],
          },
        ],
      },
      { useDatabase: false, env: { ...DEV_ENV_FULL } }
    )

    // WHEN: the visitor views the default-locale page
    await page.goto('/')
    const notice = page.getByTestId('dev-notice')

    // THEN: every slot renders in English, the display name in the title
    await expect(notice.locator('summary')).toHaveText(EN_SUMMARY)
    await expect(notice).toContainText(EN_TITLE_NAMED)
    await expect(notice).toContainText(EN_BODY)
    await expect(notice).toContainText(EN_CREDENTIALS_LABEL)
    await expect(page.getByTestId('dev-notice-cta')).toHaveText(EN_CTA)

    // WHEN: the visitor views the French page via the /fr/ URL prefix
    await page.goto('/fr/')

    // THEN: every slot follows the active locale into French — the display name
    // is locale-independent but the surrounding title template is localized
    await expect(notice.locator('summary')).toHaveText(FR_SUMMARY)
    await expect(notice).toContainText(FR_TITLE_NAMED)
    await expect(notice).toContainText(FR_BODY)
    await expect(notice).toContainText(FR_CREDENTIALS_LABEL)
    await expect(page.getByTestId('dev-notice-cta')).toHaveText(FR_CTA)

    // WHEN: the visitor views the German page, a locale the platform chrome
    // label map has no entry for
    await page.goto('/de/')

    // THEN: the notice falls back to English rather than rendering blanks or
    // leaking a translation key — the same graceful fallback as getBadgeLabel
    await expect(notice.locator('summary')).toHaveText(EN_SUMMARY)
    await expect(notice).toContainText(EN_TITLE_NAMED)
    await expect(notice).toContainText(EN_BODY)
  }
)

test(
  'CLI-COMMANDS-DEV-NOTICE-010: should put SOVRIUM_DEV_NAME in the title and fall back to Dev mode when unset',
  { tag: ['@spec', '@domain:cli'] },
  async ({ page, startServerWithSchema }) => {
    // GIVEN: a bilingual app whose dev session names it `CRM`
    await startServerWithSchema(
      {
        name: 'dev-named-app',
        languages: bilingualLanguages,
        pages: [
          {
            name: 'home',
            path: '/',
            meta: { title: 'Home' },
            components: [
              {
                type: 'text',
                element: 'h1',
                content: 'Welcome',
                i18n: { fr: { content: 'Bienvenue' } },
              },
            ],
          },
        ],
      },
      { useDatabase: false, env: { ...DEV_ENV_FULL } }
    )

    const notice = page.getByTestId('dev-notice')

    // WHEN: a visitor views the default-locale page
    await page.goto('/')
    // THEN: the app name occupies the title slot — the fallback is NOT the title
    await expect(notice).toContainText(EN_TITLE_NAMED)
    await expect(notice).not.toContainText(EN_TITLE_FALLBACK)
    // THEN: the body states the mode
    await expect(notice).toContainText(EN_BODY)

    // WHEN: the visitor switches to the French page
    await page.goto('/fr/')
    // THEN: the name slots into the localized title template (`CRM — développement`)
    await expect(notice).toContainText(FR_TITLE_NAMED)
    await expect(notice).not.toContainText(FR_TITLE_FALLBACK)

    // GIVEN: the same bilingual app rebooted WITHOUT a name. The empty
    // string is passed explicitly so an exported parent `SOVRIUM_DEV_NAME`
    // cannot leak in and satisfy the fallback assertion for the wrong reason —
    // the same inheritance trap the `SOVRIUM_DEV_MODE: ''` absence specs
    // neutralize.
    await startServerWithSchema(
      {
        name: 'dev-unnamed-app',
        languages: bilingualLanguages,
        pages: [
          {
            name: 'home',
            path: '/',
            meta: { title: 'Home' },
            components: [
              {
                type: 'text',
                element: 'h1',
                content: 'Welcome',
                i18n: { fr: { content: 'Bienvenue' } },
              },
            ],
          },
        ],
      },
      { useDatabase: false, env: { ...DEV_ENV_FULL, SOVRIUM_DEV_NAME: '' } }
    )

    // WHEN: a visitor views the default-locale page
    await page.goto('/')
    // THEN: the title falls back to `Dev mode`
    await expect(notice).toContainText(EN_TITLE_FALLBACK)
    // THEN: the body is unchanged by the name being absent
    await expect(notice).toContainText(EN_BODY)

    // WHEN: the visitor switches to the French page
    await page.goto('/fr/')
    // THEN: the title falls back in French too
    await expect(notice).toContainText(FR_TITLE_FALLBACK)
  }
)

test(
  'CLI-COMMANDS-DEV-NOTICE-011: should reveal the prefill button on a sign-in page and fill both inputs without submitting',
  { tag: ['@spec', '@domain:cli'] },
  async ({ page, startServerWithSchema }) => {
    // GIVEN: a dev-mode app whose display credentials match a real account
    // (`sovrium dev` creates the account it shows), an
    // email/password strategy, a /login page carrying an auth form, and a
    // post-login dashboard to land on.
    const devAccount = {
      email: DEV_EMAIL,
      password: 'DevAccess123!',
      name: 'Dev Admin',
    }
    await startServerWithSchema(
      {
        name: 'dev-prefill-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        pages: [
          {
            name: 'login',
            path: '/login',
            meta: { lang: 'en-US', title: 'Login', description: 'Sign in to the app' },
            components: [
              {
                type: 'form',
                props: { id: 'login-form' },
                action: {
                  type: 'auth',
                  method: 'login',
                  strategy: 'email',
                  onSuccess: { navigate: '/dashboard' },
                },
              },
            ],
          },
          {
            name: 'dashboard',
            path: '/dashboard',
            meta: { lang: 'en-US', title: 'Dashboard', description: 'Dev dashboard' },
            components: [{ type: 'text', element: 'h1', content: 'Dashboard' }],
          },
        ],
      },
      {
        adminBootstrap: devAccount,
        env: {
          SOVRIUM_DEV_MODE: 'on',
          SOVRIUM_DEV_NAME: DEV_NAME,
          SOVRIUM_DEV_URL: DEV_URL,
          SOVRIUM_DEV_EMAIL: devAccount.email,
          SOVRIUM_DEV_PASSWORD: devAccount.password,
        },
      }
    )

    // WHEN: a visitor opens the sign-in page
    await page.goto('/login')

    // THEN: the auth form the prefill script keys off is present, its inputs empty
    const loginForm = page.locator('form[data-action-type="auth"]')
    await expect(loginForm).toBeVisible()
    const emailInput = loginForm.locator('input[name="email"]')
    const passwordInput = loginForm.locator('input[name="password"]')
    await expect(emailInput).toHaveValue('')
    await expect(passwordInput).toHaveValue('')

    // THEN: the inline script has detected the auth form and unhidden the prefill
    // button inside the credentials block
    const prefill = page.getByTestId('dev-notice-prefill')
    await expect(prefill).toBeVisible()
    await expect(prefill).toHaveText(EN_PREFILL)

    // WHEN: the visitor clicks the prefill button
    await prefill.click()

    // THEN: both inputs now carry the dev credentials from the button's
    // data-dev-* attributes
    await expect(emailInput).toHaveValue(devAccount.email)
    await expect(passwordInput).toHaveValue(devAccount.password)

    // THEN: prefill is FILL-ONLY — it never auto-submits, so the visitor stays
    // on the sign-in page with no navigation
    await expect(page).toHaveURL(/\/login/)

    // WHEN: the visitor themselves submits the pre-filled form. The auth island's
    // inputs are uncontrolled (defaultValue + FormData reads), so the DOM-set
    // values are exactly what gets submitted.
    await loginForm.locator('button[type="submit"]').click()

    // THEN: the sign-in succeeds and lands on the configured dashboard
    await expect(page).toHaveURL(/\/dashboard/)
  }
)

test(
  'CLI-COMMANDS-DEV-NOTICE-012: should keep the prefill button hidden on a page that has no auth form',
  { tag: ['@spec', '@domain:cli'] },
  async ({ page, startServerWithSchema }) => {
    // GIVEN: dev mode WITH display credentials (so the credentials block
    // and its prefill button are rendered) but a plain homepage with no auth form
    await startServerWithSchema(
      { name: 'dev-prefill-no-form-app' },
      { useDatabase: false, env: { ...DEV_ENV_FULL } }
    )

    // WHEN: a visitor lands on the homepage
    await page.goto('/')

    // THEN: the credentials block renders (both display credentials are set)
    await expect(page.getByTestId('dev-notice-credentials')).toBeVisible()

    // THEN: the prefill button EXISTS in the DOM but stays hidden — the inline
    // script only unhides it on a page carrying an auth form, and this page has
    // none. Assert hidden, NOT absence: the button ships on every credentialed
    // notice; only its visibility is page-gated.
    const prefill = page.getByTestId('dev-notice-prefill')
    await expect(prefill).toHaveCount(1)
    await expect(prefill).toBeHidden()
  }
)

test(
  'CLI-COMMANDS-DEV-NOTICE-013: should warn at boot when dev mode shows its sign-in pair behind a public origin, and stay quiet on loopback',
  { tag: ['@spec', '@domain:cli'] },
  async ({ request, startServerWithSchema, serverOutput }) => {
    // GIVEN: an app with `auth`, booted in dev mode with the sign-in pair set,
    // behind a public origin — the shape of an instance someone forgot to take
    // out of dev mode before launch. Spawned so the banner is readable.
    const devModeApp = {
      name: 'dev-public-origin-app',
      auth: { strategies: [{ type: 'emailAndPassword' as const }] },
    }
    await startServerWithSchema(devModeApp, {
      mode: 'spawn',
      env: { ...DEV_ENV_FULL, BASE_URL: 'https://app.example.com' },
    })

    // WHEN: the boot banner has been printed
    // THEN: one warning line says dev mode is on, names the public host and the
    // exposed email, and says what to unset before launch
    const warning = serverOutput()
      .split('\n')
      .filter((line) => line.includes('Dev mode is on'))
    expect(warning).toHaveLength(1)
    expect(warning[0]).toContain('⚠')
    expect(warning[0]).toContain('app.example.com')
    expect(warning[0]).toContain(DEV_EMAIL)
    expect(warning[0]).toContain('SOVRIUM_DEV_MODE')

    // AND: dev mode is a warning, never a refusal — the instance serves
    expect((await request.get('/api/health')).status()).toBe(200)

    // GIVEN: the same app in dev mode on a loopback origin (no BASE_URL) — the
    // normal `sovrium dev` shape on a developer's machine. `serverOutput()`
    // accumulates every spawned server of the test, so only what follows this
    // offset belongs to the loopback boot.
    const loopbackFrom = serverOutput().length
    await startServerWithSchema(devModeApp, {
      mode: 'spawn',
      freshDatabase: true,
      env: { ...DEV_ENV_FULL, BASE_URL: '' },
    })

    // THEN: its banner was printed, and it carries no dev-mode warning
    const loopbackOutput = serverOutput().slice(loopbackFrom)
    expect(loopbackOutput).toContain('http://127.0.0.1:')
    expect(loopbackOutput).not.toContain('Dev mode is on')
  }
)

test(
  'CLI-COMMANDS-DEV-NOTICE-014: with dev mode on, a public BASE_URL and SOVRIUM_DEV_PUBLIC=on, the boot banner prints no dev-mode warning, every response carries X-Robots-Tag noindex, the homepage carries a noindex robots meta and robots.txt answers Disallow /',
  { tag: ['@spec', '@domain:cli'] },
  async ({ request, startServerWithSchema, serverOutput }) => {
    // GIVEN: the 013 shape — an app with `auth` in dev mode, the sign-in pair
    // set, a public `BASE_URL` — whose operator says the public address is on
    // purpose with `SOVRIUM_DEV_PUBLIC=on`, the way a hosted preview of a
    // dev-mode app runs. Spawned so the banner is readable.
    await startServerWithSchema(
      {
        name: 'dev-public-ack-app',
        auth: { strategies: [{ type: 'emailAndPassword' as const }] },
      },
      {
        mode: 'spawn',
        env: { ...DEV_ENV_FULL, BASE_URL: 'https://app.example.com', SOVRIUM_DEV_PUBLIC: 'on' },
      }
    )

    // WHEN: the boot banner has been printed
    const banner = serverOutput()

    // THEN: the banner was printed (positive control: the ready line), and no
    // line is the dev-mode public-origin warning — other `⚠` posture lines,
    // such as the unclaimed-admin one, may print; only this one is absent
    expect(banner).toContain('Server ready')
    const devWarning = banner
      .split('\n')
      .filter((line) => line.includes('⚠') && line.includes('Dev mode is on'))
    expect(devWarning).toHaveLength(0)

    // WHEN: a visitor opens the homepage and a crawler reads robots.txt
    const home = await request.get('/')
    const robots = await request.get('/robots.txt')

    // THEN: the instance still serves, and the response asks not to be indexed
    expect(home.status()).toBe(200)
    expect(home.headers()['x-robots-tag']).toContain('noindex')

    // AND: the page carries the noindex robots meta
    expect(await home.text()).toMatch(NOINDEX_META)

    // AND: robots.txt closes the whole site
    expect(robots.status()).toBe(200)
    expect(robots.headers()['x-robots-tag']).toContain('noindex')
    expect(closesSiteToEveryCrawler(await robots.text())).toBe(true)
  }
)

test(
  'CLI-COMMANDS-DEV-NOTICE-015: with dev mode on and SOVRIUM_DEV_PUBLIC unset, none of the noindex effects appear and the public-origin warning still prints exactly once',
  { tag: ['@spec', '@domain:cli'] },
  async ({ request, startServerWithSchema, serverOutput }) => {
    // GIVEN: the same dev-mode app behind the same public origin, with
    // `SOVRIUM_DEV_PUBLIC` empty — the harness forwards every parent `SOVRIUM_*`
    // variable, and the empty string counts as unset
    await startServerWithSchema(
      {
        name: 'dev-public-unacknowledged-app',
        auth: { strategies: [{ type: 'emailAndPassword' as const }] },
      },
      {
        mode: 'spawn',
        env: { ...DEV_ENV_FULL, BASE_URL: 'https://app.example.com', SOVRIUM_DEV_PUBLIC: '' },
      }
    )

    // WHEN: the boot banner has been printed
    // THEN: the 013 warning is still there, exactly once
    const warning = serverOutput()
      .split('\n')
      .filter((line) => line.includes('⚠') && line.includes('Dev mode is on'))
    expect(warning).toHaveLength(1)

    // WHEN: a visitor opens the homepage and a crawler reads robots.txt
    const home = await request.get('/')
    const robots = await request.get('/robots.txt')

    // THEN: the homepage serves with no noindex header and no noindex meta
    // (the homepage serving is the positive control for both absences)
    expect(home.status()).toBe(200)
    expect(home.headers()['x-robots-tag'] ?? '').not.toContain('noindex')
    expect(await home.text()).not.toMatch(NOINDEX_META)

    // AND: robots.txt still serves and does not close the whole site
    expect(robots.status()).toBe(200)
    expect(robots.headers()['x-robots-tag'] ?? '').not.toContain('noindex')
    expect(closesSiteToEveryCrawler(await robots.text())).toBe(false)
  }
)

/** A two-page app, so the panel can be closed on one page and met again on the next. */
const twoPageApp = {
  name: 'dev-collapse-app',
  pages: [
    {
      name: 'home',
      path: '/',
      meta: { lang: 'en-US', title: 'Leads' },
      components: [{ type: 'text', element: 'h1', content: 'Leads this week' }],
    },
    {
      name: 'pipeline',
      path: '/pipeline',
      meta: { lang: 'en-US', title: 'Pipeline' },
      components: [{ type: 'text', element: 'h1', content: 'Pipeline by stage' }],
    },
  ],
} as const

test(
  'CLI-COMMANDS-DEV-NOTICE-016: should keep the panel closed across navigation and reloads once closed, open again once reopened, and open for a browser that never chose',
  { tag: ['@spec', '@domain:cli'] },
  async ({ browser, page, startServerWithSchema }) => {
    // GIVEN: a dev-mode instance with two pages
    await startServerWithSchema(twoPageApp, { useDatabase: false, env: { ...DEV_ENV_FULL } })
    await page.goto('/')
    const notice = page.getByTestId('dev-notice')
    const body = notice.getByText(EN_BODY)
    await expect(notice).toHaveAttribute('open', '')

    // WHEN: the reader closes the panel and opens the next page
    await notice.locator('summary').click()
    await expect(notice).not.toHaveAttribute('open', '')
    await page.goto('/pipeline')

    // THEN: the panel is closed there, its body hidden
    await expect(notice).not.toHaveAttribute('open', '')
    await expect(body).toBeHidden()

    // AND: it stays closed after a reload
    await page.reload()
    await expect(notice).not.toHaveAttribute('open', '')

    // WHEN: the reader opens it again and goes back to the first page
    await notice.locator('summary').click()
    await expect(notice).toHaveAttribute('open', '')
    await page.goto('/')

    // THEN: it is open there
    await expect(notice).toHaveAttribute('open', '')
    await expect(body).toBeVisible()

    // WHEN: the reader closes it once more, and another browser profile opens the app
    await notice.locator('summary').click()
    await expect(notice).not.toHaveAttribute('open', '')
    const other = await browser.newContext()
    const tab = await other.newPage()
    await tab.goto(new URL('/pipeline', page.url()).toString())

    // THEN: that browser, which never chose, sees the panel open
    await expect(tab.getByTestId('dev-notice')).toHaveAttribute('open', '')
    await other.close()
  }
)

test(
  'CLI-COMMANDS-DEV-NOTICE-017: should never draw a closed panel open first, and serve no trace of the kept state without dev mode',
  { tag: ['@spec', '@domain:cli'] },
  async ({ page, request, startServerWithSchema }) => {
    // GIVEN: a dev-mode instance, and a page that notes whether the panel is
    // ever open in a frame the browser is about to paint, from the first one
    await startServerWithSchema(twoPageApp, { useDatabase: false, env: { ...DEV_ENV_FULL } })
    await page.addInitScript(() => {
      const seen = { open: false, framesAfterLoad: 0 }
      Object.defineProperty(window, '__devNoticeSeenOpen', { get: () => seen.open })
      const look = () => {
        const details = document.querySelector('[data-testid="dev-notice"]')
        if (details instanceof HTMLDetailsElement && details.open) seen.open = true
      }
      const watch = () => {
        look()
        if (document.readyState === 'complete') seen.framesAfterLoad += 1
        if (seen.framesAfterLoad < 3) requestAnimationFrame(watch)
      }
      requestAnimationFrame(watch)
      document.addEventListener('DOMContentLoaded', look)
    })

    // CONTROL: on a first visit the panel is open, and the watcher sees it
    await page.goto('/')
    await page.waitForLoadState('load')
    expect(
      await page.evaluate(() => (window as { __devNoticeSeenOpen?: boolean }).__devNoticeSeenOpen)
    ).toBe(true)

    // WHEN: the reader closes it and opens the next page
    await page.getByTestId('dev-notice').locator('summary').click()
    await page.goto('/pipeline')
    await page.waitForLoadState('load')

    // THEN: the panel was closed in every frame painted, not opened then shut
    expect(
      await page.evaluate(() => (window as { __devNoticeSeenOpen?: boolean }).__devNoticeSeenOpen)
    ).toBe(false)
    await expect(page.getByTestId('dev-notice')).not.toHaveAttribute('open', '')

    // CONTROL: the dev-mode page names the panel in its HTML
    expect(await (await request.get('/pipeline')).text()).toContain('dev-notice')

    // WHEN: the same app is served without dev mode
    await startServerWithSchema(twoPageApp, {
      useDatabase: false,
      env: {
        SOVRIUM_DEV_MODE: '',
        SOVRIUM_DEV_EMAIL: DEV_EMAIL,
        SOVRIUM_DEV_PASSWORD: DEV_PASSWORD,
      },
    })
    const html = await (await request.get('/pipeline')).text()

    // THEN: its HTML carries neither the panel nor anything that keeps its state
    expect(html).not.toMatch(/dev-?notice/i)
    expect(html).not.toContain(DEV_EMAIL)
  }
)

// ============================================================================
// REGRESSION TEST (@regression)
// Consolidated dev-mode journey covering every @spec behaviour above
// ============================================================================

test(
  'CLI-COMMANDS-DEV-NOTICE-REGRESSION: a dev-mode instance explains itself on every surface and leaks nothing when dev mode is off',
  { tag: ['@regression', '@domain:cli'] },
  async ({ browser, page, request, startServerWithSchema, signIn, serverOutput }) => {
    // GIVEN: a bilingual dev-mode instance with auth, a form, a not-yet-open form,
    // a real bootstrapped admin, and every dev-mode variable set
    const admin = { email: 'admin@example.com', password: 'AdminPass123!', name: 'Site Admin' }
    await startServerWithSchema(
      {
        name: 'dev-notice-regression-app',
        languages: bilingualLanguages,
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [leadsTable],
        forms: [
          {
            id: 1,
            name: 'signup',
            title: 'Join the waitlist',
            submitTo: { table: 'leads' },
            fields: [{ kind: 'table-field', column: 'email', required: true }],
          },
          {
            id: 2,
            name: 'launch',
            title: 'Product Launch RSVP',
            submitTo: { table: 'leads' },
            availability: { opensAt: '2099-01-01T00:00:00Z' },
            fields: [{ kind: 'table-field', column: 'email', required: true }],
          },
        ],
        pages: [
          {
            name: 'home',
            path: '/',
            meta: { title: 'Home' },
            components: [
              {
                type: 'text',
                element: 'h1',
                content: 'Welcome',
                i18n: { fr: { content: 'Bienvenue' }, de: { content: 'Willkommen' } },
              },
            ],
          },
          {
            name: 'login',
            path: '/login',
            meta: { lang: 'en-US', title: 'Login', description: 'Sign in to the app' },
            components: [
              {
                type: 'form',
                props: { id: 'login-form' },
                action: { type: 'auth', method: 'login', strategy: 'email' },
              },
            ],
          },
        ],
      },
      { adminBootstrap: admin, env: { ...DEV_ENV_FULL } }
    )

    await test.step('CLI-COMMANDS-DEV-NOTICE-001: notice renders expanded bottom-left', async () => {
      await page.goto('/')
      const notice = page.getByTestId('dev-notice')
      await expect(notice).toBeVisible()
      expect(await notice.evaluate((el) => el.tagName.toLowerCase())).toBe('details')
      await expect(notice).toHaveAttribute('open', '')
      await expect(notice).toContainText(EN_TITLE_NAMED)
      await expect(notice).toContainText(EN_BODY)
      expect(await notice.evaluate((el) => window.getComputedStyle(el).position)).toBe('fixed')
      const box = await notice.boundingBox()
      const viewport = page.viewportSize()
      expect(box!.x).toBeLessThan(viewport!.width / 2)
    })

    await test.step('CLI-COMMANDS-DEV-NOTICE-003: credentials block renders with both display values', async () => {
      const credentials = page.getByTestId('dev-notice-credentials')
      await expect(credentials).toBeVisible()
      await expect(credentials).toContainText(EN_CREDENTIALS_LABEL)
      await expect(credentials).toContainText(DEV_EMAIL)
    })

    await test.step('CLI-COMMANDS-DEV-NOTICE-004: real admin credentials never reach the HTML', async () => {
      const html = await (await request.get('/')).text()
      expect(html).not.toContain(admin.password)
    })

    await test.step('CLI-COMMANDS-DEV-NOTICE-005: call to action points at SOVRIUM_DEV_URL', async () => {
      await expect(page.getByTestId('dev-notice-cta')).toHaveAttribute('href', DEV_URL)
    })

    await test.step('CLI-COMMANDS-DEV-NOTICE-006: collapses and re-expands with zero client JS', async () => {
      const notice = page.getByTestId('dev-notice')
      const summary = notice.locator('summary')
      await expect(notice.locator('[data-island]')).toHaveCount(0)
      await summary.click()
      await expect(notice).not.toHaveAttribute('open', '')
      await summary.focus()
      await page.keyboard.press('Enter')
      await expect(notice).toHaveAttribute('open', '')
    })

    await test.step('CLI-COMMANDS-DEV-NOTICE-010: app name occupies the title, the body states the mode', async () => {
      const notice = page.getByTestId('dev-notice')
      await expect(notice).toContainText(EN_TITLE_NAMED)
      await expect(notice).not.toContainText(EN_TITLE_FALLBACK)
      await expect(notice).toContainText(EN_BODY)
    })

    await test.step('CLI-COMMANDS-DEV-NOTICE-011: prefill button fills the sign-in form without submitting', async () => {
      await page.goto('/login')
      const loginForm = page.locator('form[data-action-type="auth"]')
      await expect(loginForm).toBeVisible()
      const prefill = page.getByTestId('dev-notice-prefill')
      await expect(prefill).toBeVisible()
      await prefill.click()
      await expect(loginForm.locator('input[name="email"]')).toHaveValue(DEV_EMAIL)
      await expect(loginForm.locator('input[name="password"]')).toHaveValue(DEV_PASSWORD)
      // Fill-only: no navigation, the visitor stays on the sign-in page
      await expect(page).toHaveURL(/\/login/)
    })

    await test.step('CLI-COMMANDS-DEV-NOTICE-012: prefill button stays hidden on a page with no auth form', async () => {
      await page.goto('/')
      await expect(page.getByTestId('dev-notice-credentials')).toBeVisible()
      const prefill = page.getByTestId('dev-notice-prefill')
      await expect(prefill).toHaveCount(1)
      await expect(prefill).toBeHidden()
    })

    await test.step('CLI-COMMANDS-DEV-NOTICE-009: labels follow locale with English fallback', async () => {
      await page.goto('/fr/')
      await expect(page.getByTestId('dev-notice')).toContainText(FR_TITLE_NAMED)
      await expect(page.getByTestId('dev-notice-cta')).toHaveText(FR_CTA)
      await page.goto('/de/')
      await expect(page.getByTestId('dev-notice')).toContainText(EN_TITLE_NAMED)
    })

    await test.step('CLI-COMMANDS-DEV-NOTICE-007: renders on form, closed-form and 404 surfaces', async () => {
      await page.goto('/forms/signup')
      await expect(page.getByTestId('dev-notice')).toBeVisible()
      await page.goto('/forms/launch')
      await expect(page.getByTestId('dev-notice')).toBeVisible()
      await page.goto('/this-page-does-not-exist')
      await expect(page.getByTestId('dev-notice')).toBeVisible()
    })

    await test.step('CLI-COMMANDS-DEV-NOTICE-008: never renders on the /_admin console', async () => {
      await signIn({ email: admin.email, password: admin.password })
      await page.goto('/_admin')
      await expect(page.getByTestId('admin-sidebar')).toBeVisible()
      await expect(page.getByTestId('dev-notice')).toHaveCount(0)
    })

    await test.step('CLI-COMMANDS-DEV-NOTICE-002: disabling the master switch leaks nothing', async () => {
      await startServerWithSchema(
        { name: 'dev-notice-regression-off-app' },
        {
          useDatabase: false,
          env: {
            SOVRIUM_DEV_MODE: '',
            SOVRIUM_DEV_URL: DEV_URL,
            SOVRIUM_DEV_EMAIL: DEV_EMAIL,
            SOVRIUM_DEV_PASSWORD: DEV_PASSWORD,
          },
        }
      )
      await page.goto('/')
      await expect(page.getByTestId('dev-notice')).toHaveCount(0)
      const html = await (await request.get('/')).text()
      expect(html).not.toContain(EN_BODY)
      expect(html).not.toContain(DEV_EMAIL)
    })

    await test.step('CLI-COMMANDS-DEV-NOTICE-013: a public origin in dev mode prints one warning naming the email', async () => {
      await startServerWithSchema(
        {
          name: 'dev-notice-regression-public-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        {
          mode: 'spawn',
          freshDatabase: true,
          env: { ...DEV_ENV_FULL, BASE_URL: 'https://app.example.com' },
        }
      )
      const warning = serverOutput()
        .split('\n')
        .filter((line) => line.includes('Dev mode is on'))
      expect(warning).toHaveLength(1)
      expect(warning[0]).toContain(DEV_EMAIL)
    })

    await test.step('CLI-COMMANDS-DEV-NOTICE-015: without SOVRIUM_DEV_PUBLIC indexing is untouched', async () => {
      // Still on the 013 boot: SOVRIUM_DEV_PUBLIC unset, the warning printed above
      const home = await request.get('/')
      expect(home.status()).toBe(200)
      expect(home.headers()['x-robots-tag'] ?? '').not.toContain('noindex')
      expect(await home.text()).not.toMatch(NOINDEX_META)
      expect(closesSiteToEveryCrawler(await (await request.get('/robots.txt')).text())).toBe(false)
    })

    await test.step('CLI-COMMANDS-DEV-NOTICE-014: SOVRIUM_DEV_PUBLIC=on silences the warning and closes indexing', async () => {
      // `serverOutput()` accumulates every spawned server of the test: only
      // what follows this offset belongs to this boot.
      const publicFrom = serverOutput().length
      await startServerWithSchema(
        {
          name: 'dev-notice-regression-public-ack-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        {
          mode: 'spawn',
          freshDatabase: true,
          env: { ...DEV_ENV_FULL, BASE_URL: 'https://app.example.com', SOVRIUM_DEV_PUBLIC: 'on' },
        }
      )
      const publicOutput = serverOutput().slice(publicFrom)
      expect(publicOutput).toContain('Server ready')
      expect(publicOutput).not.toContain('Dev mode is on')
      const home = await request.get('/')
      expect(home.headers()['x-robots-tag']).toContain('noindex')
      expect(await home.text()).toMatch(NOINDEX_META)
      expect(closesSiteToEveryCrawler(await (await request.get('/robots.txt')).text())).toBe(true)
    })

    await test.step('CLI-COMMANDS-DEV-NOTICE-016: the panel stays closed across pages and reloads, in that browser only', async () => {
      await startServerWithSchema(twoPageApp, { useDatabase: false, env: { ...DEV_ENV_FULL } })
      await page.goto('/')
      const notice = page.getByTestId('dev-notice')
      const body = notice.getByText(EN_BODY)
      await expect(notice).toHaveAttribute('open', '')
      await notice.locator('summary').click()
      await expect(notice).not.toHaveAttribute('open', '')
      await page.goto('/pipeline')
      await expect(notice).not.toHaveAttribute('open', '')
      await expect(body).toBeHidden()
      await page.reload()
      await expect(notice).not.toHaveAttribute('open', '')
      await notice.locator('summary').click()
      await expect(notice).toHaveAttribute('open', '')
      await page.goto('/')
      await expect(notice).toHaveAttribute('open', '')
      await expect(body).toBeVisible()
      await notice.locator('summary').click()
      await expect(notice).not.toHaveAttribute('open', '')
      const other = await browser.newContext()
      const tab = await other.newPage()
      await tab.goto(new URL('/pipeline', page.url()).toString())
      await expect(tab.getByTestId('dev-notice')).toHaveAttribute('open', '')
      await other.close()
    })

    await test.step('CLI-COMMANDS-DEV-NOTICE-017: a closed panel is never drawn open first, and nothing of it is served without dev mode', async () => {
      // A fresh browser, so the frame watcher stays out of the steps above.
      const watched = await browser.newContext({ baseURL: new URL(page.url()).origin })
      const tab = await watched.newPage()
      await tab.addInitScript(() => {
        const seen = { open: false, framesAfterLoad: 0 }
        Object.defineProperty(window, '__devNoticeSeenOpen', { get: () => seen.open })
        const look = () => {
          const details = document.querySelector('[data-testid="dev-notice"]')
          if (details instanceof HTMLDetailsElement && details.open) seen.open = true
        }
        const watch = () => {
          look()
          if (document.readyState === 'complete') seen.framesAfterLoad += 1
          if (seen.framesAfterLoad < 3) requestAnimationFrame(watch)
        }
        requestAnimationFrame(watch)
        document.addEventListener('DOMContentLoaded', look)
      })
      const seenOpen = () =>
        tab.evaluate(() => (window as { __devNoticeSeenOpen?: boolean }).__devNoticeSeenOpen)
      await tab.goto('/')
      await tab.waitForLoadState('load')
      expect(await seenOpen()).toBe(true)
      await tab.getByTestId('dev-notice').locator('summary').click()
      await tab.goto('/pipeline')
      await tab.waitForLoadState('load')
      expect(await seenOpen()).toBe(false)
      await expect(tab.getByTestId('dev-notice')).not.toHaveAttribute('open', '')
      await watched.close()
      expect(await (await request.get('/pipeline')).text()).toContain('dev-notice')
      await startServerWithSchema(twoPageApp, {
        useDatabase: false,
        env: {
          SOVRIUM_DEV_MODE: '',
          SOVRIUM_DEV_EMAIL: DEV_EMAIL,
          SOVRIUM_DEV_PASSWORD: DEV_PASSWORD,
        },
      })
      const html = await (await request.get('/pipeline')).text()
      expect(html).not.toMatch(/dev-?notice/i)
      expect(html).not.toContain(DEV_EMAIL)
    })
  }
)
