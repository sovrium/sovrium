/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * E2E specs for the Native Admin Dashboard keyboard accessibility.
 *
 * Source story: docs/user-stories/as-business-admin/admin/console/dashboard/a11y-keyboard.md
 * Source: src/admin/config/components/console-shell.ts
 *
 * The dashboard must be keyboard-operable: ⌘K opens the command palette (focus
 * in its input) and Tab order reaches the sidebar with visible focus. Assertions
 * are ARIA + focus-state based.
 *
 * The dashboard is a pure operational Data console (config code-only, ADR-022), so its
 * keyboard behaviours are the palette's opening and the sidebar's focus.
 */

import { itemTitles } from '@/specs/admin/_items'
import { rowActionNames } from '@/specs/admin/_row-actions'
import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

const ADMIN = { email: 'admin@example.com', password: 'AdminPass123!', name: 'Dashboard Admin' }

const a11yApp = {
  name: 'admin-dashboard-a11y-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [{ name: 'contacts', fields: [{ name: 'email', type: 'single-line-text' }] }],
} as const

/**
 * Boot with NO AI provider. The `ai` runtime capability reads whether a provider is
 * configured — every app carries the built-in System Agent, so declaring no agents does
 * not turn it off. The fixture injects the AI mock provider by default, so a test about
 * that host blanks the provider explicitly.
 */
/**
 * The shell with one manual automation, so the catalogue grid has a row whose
 * Resume and Pause swap places when one of them is pressed.
 */
const rowActionApp = {
  ...a11yApp,
  name: 'admin-dashboard-a11y-row-action-app',
  automations: [
    {
      name: 'weekly-report',
      trigger: { type: 'manual' },
      actions: [{ name: 'stamp', type: 'date', operator: 'now', props: { pattern: 'yyyy-MM-dd' } }],
    },
  ],
} as const

const NO_AI_PROVIDER = { env: { AI_PROVIDER: '' } } as const

/**
 * One app reaching every console route family a page heading has to cover:
 * a table, a form, a bucket and an automation beside the auth, people and
 * Developers pages every console carries (`-012`).
 */
const everyFamilyApp = {
  ...rowActionApp,
  name: 'admin-dashboard-a11y-every-family-app',
  forms: [
    {
      id: 1,
      name: 'contact',
      title: 'Contact',
      submitTo: { storeSubmission: true },
      fields: [
        { kind: 'standalone', name: 'email', inputType: 'email', label: 'Email', required: true },
      ],
    },
  ],
  buckets: [{ name: 'documents' }],
} as const

/**
 * The console routes `-012` reads, one per page family, with the name each
 * one's heading carries. A page added to the console without a drawn heading
 * fails here once its route joins the list. A detail page is headed by its
 * OBJECT — the table, the form, the bucket — and My profile by the page's own
 * name, not the operator's.
 */
const HEADED_CONSOLE_ROUTES = [
  ['/_admin', 'Overview'],
  ['/_admin/records/contacts', 'Contacts'],
  ['/_admin/submissions/contact', 'Contact'],
  ['/_admin/files/documents', 'Documents'],
  ['/_admin/runs', 'Runs'],
  ['/_admin/users', 'Users'],
  ['/_admin/organisation', 'Access'],
  ['/_admin/api', 'API'],
  ['/_admin/mcp', 'MCP'],
  ['/_admin/changelog', 'Changelog'],
  ['/_admin/env', 'Environment'],
  ['/_admin/audit-log', 'Audit log'],
  ['/_admin/profile', 'My profile'],
] as const

test.describe('US-ADMIN-CONSOLE-DASHBOARD-A11Y-KEYBOARD: ⌘K palette, keyboard nav, modal focus management', () => {
  test(
    'ADMIN-DASHBOARD-A11Y-KEYBOARD-001: ⌘K / Ctrl+K opens the command palette with focus in its input',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin on the shell
      await startServerWithSchema(a11yApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin')

      // WHEN: the admin presses the command-palette shortcut
      await page.keyboard.press('ControlOrMeta+k')

      // THEN: the palette dialog opens and its search input has focus
      const palette = page.getByRole('dialog', { name: 'Search' })
      await expect(palette).toBeVisible()
      await expect(palette.getByRole('combobox')).toBeFocused()
    }
  )

  /**
   * THE POINTER PATH TO THE PALETTE.
   *
   * The header's `Search… ⌘K` button is the most prominent control in the console, and
   * clicking it opens the palette. The keyboard shortcut and the click are two
   * bindings: every other palette assertion opens with
   * `keyboard.press('ControlOrMeta+k')`, and focusing the button proves only that it
   * exists and is reachable, never that pressing it does anything.
   *
   * The `console-shell` block draws the control in the sticky header's end slot
   * (`[data-testid="chrome-end"]`), and the locators are scoped there.
   *
   * So `-004` is deliberately narrow and deliberately redundant-looking: it clicks, and
   * asserts the effect. The binding is `[data-command-palette-trigger]`: a behaviour
   * hook must not depend on display copy, because copy gets translated and a data
   * attribute does not.
   */
  test(
    'ADMIN-DASHBOARD-A11Y-KEYBOARD-004: CLICKING the header search button opens the palette with focus in its input — not only ⌘K',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin on the shell, with the palette closed
      await startServerWithSchema(a11yApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin')
      await expect(page.getByRole('dialog', { name: 'Search' })).toHaveCount(0)

      // WHEN: the admin CLICKS the search affordance — the pointer path, which is how
      // most operators reach it.
      //
      // SCOPED TO THE HEADER'S END SLOT, which is what the test title claims:
      // the standing search control sits in the sticky header. `getByRole`'s `name`
      // matches the accessible name as a case-insensitive SUBSTRING by default, so a
      // bare `{ name: 'Search' }` would resolve to any control whose name merely
      // contains the word. The ancestor plus the anchored pattern is what makes the
      // locator mean the header's control: the name is its visible text, "Search…" on a
      // wide header and "Search" when only the icon is drawn (WCAG 2.5.3, label in
      // name).
      await page
        .getByTestId('chrome-end')
        .getByRole('button', { name: /^Search…?$/ })
        .click()

      // THEN: the palette opens and is usable — focus lands in the input, so the
      // operator can type immediately. Asserting only that the dialog appeared
      // would leave the same class of gap one level down.
      const palette = page.getByRole('dialog', { name: 'Search' })
      await expect(palette).toBeVisible()
      await expect(palette.getByRole('combobox')).toBeFocused()
    }
  )

  test(
    'ADMIN-DASHBOARD-A11Y-KEYBOARD-005: the palette trigger is bound by data attribute, not by its accessible name, so re-voicing the console cannot silently break it',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin on the shell
      await startServerWithSchema(a11yApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin')

      // WHEN: the trigger is located by its BEHAVIOUR HOOK rather than its copy.
      //
      // The count is PER CONTROL, scoped to the header's end slot: one delegated
      // `closest(…)` handler drives every element carrying the hook, so no
      // trigger can be unbound by a copy change. `-009` below owns how many
      // triggers Welcome carries; this one stays on the header's.
      const trigger = page.locator('[data-testid="chrome-end"] [data-command-palette-trigger]')
      await expect(trigger).toHaveCount(1)
      await trigger.click()

      // THEN: the palette opens. This is the durable half of the contract: a binding
      // through `aria-label` would let a copy change in one file silently unbind a
      // control in another. With the hook pinned, a re-voicing fails THIS test loudly
      // instead of failing an operator quietly.
      await expect(page.getByRole('dialog', { name: 'Search' })).toBeVisible()
    }
  )

  /**
   * ONE CONTROL, ONE NAME.
   *
   * The console's shell carries a palette trigger on every surface. A second search box
   * on `/_admin` reading the same `$t:admin.shell.search` would make a reader listing
   * the page's buttons hear "Search", then "Search", with nothing to choose between
   * them — the plainest form of the duplicate-name defect.
   *
   * The Overview opens on what needs attention, and search is the shell's palette, here
   * as on every other page. So on Welcome there is ONE palette trigger, it is the
   * shell's, it is named by the verb it shows, and it opens the palette. A page that
   * grew a search box of its own would light this up whatever it named it.
   *
   * The test boots with {@link NO_AI_PROVIDER}, because the fixture injects a mock
   * provider by default and the page must read the same on a host that has none.
   */
  test(
    'ADMIN-DASHBOARD-A11Y-KEYBOARD-009: Welcome carries ONE palette trigger, the shell\'s "Search", with no search box of its own beside it, and that trigger opens the palette',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin on Welcome, on a host with no AI provider
      await startServerWithSchema(a11yApp, { adminBootstrap: ADMIN, ...NO_AI_PROVIDER })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin')
      await expect(page.getByTestId('welcome-greeting')).toHaveCount(1)

      // THEN: one control on the page opens the palette, and it is the shell's
      const triggers = page.locator('[data-command-palette-trigger]')
      await expect(triggers).toHaveCount(1)
      await expect(
        page.getByTestId('chrome-end').locator('[data-command-palette-trigger]')
      ).toHaveCount(1)

      // AND: it announces the verb as it reads ("Search…"), once — and no rival
      // name survives. The anchored pattern is load-bearing: `getByRole`'s `name`
      // is a substring match
      const headerTrigger = page.getByRole('button', { name: /^Search…?$/ })
      await expect(headerTrigger).toHaveCount(1)
      await expect(page.getByRole('button', { name: 'Search the app', exact: true })).toHaveCount(0)
      await expect(page.getByTestId('welcome-search-trigger')).toHaveCount(0)

      // WHEN/THEN: it opens the palette with focus in its search field
      await headerTrigger.click()
      const palette = page.getByRole('dialog', { name: 'Search' })
      await expect(palette).toBeVisible()
      await expect(palette.getByRole('combobox')).toBeFocused()
      await page.keyboard.press('Escape')
      await expect(palette).toHaveCount(0)
    }
  )

  /**
   * ONE CLEAN ACCESSIBLE NAME. A screen reader announces the palette dialog's whole
   * name, so it is one short word and never a list of alternative titles.
   *
   * Every locator in this file and in `global-search.spec.ts` uses the single name
   * `Search`, which is what an operator would call it and what the trigger already
   * says. `-006` pins the name so it cannot acquire a tail the next time a spec wants
   * its own handle — the right tool for that is a `data-testid`, never the accessible
   * name.
   */
  test(
    'ADMIN-DASHBOARD-A11Y-KEYBOARD-006: the palette dialog announces ONE accessible name, not a concatenation of every spec that wanted a handle',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin with the palette open
      await startServerWithSchema(a11yApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin')

      // WHEN: the admin opens the palette
      await page.keyboard.press('ControlOrMeta+k')
      const palette = page.getByRole('dialog', { name: 'Search' })
      await expect(palette).toBeVisible()

      // THEN: the name is exactly "Search" — a screen-reader user hears one
      // short label, not three alternative titles for the same dialog.
      await expect(palette).toHaveAttribute('aria-label', 'Search')
    }
  )

  test(
    'ADMIN-DASHBOARD-A11Y-KEYBOARD-003: Tab moves focus into the sidebar with a visible focus indicator',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin on the shell
      await startServerWithSchema(a11yApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin')

      // WHEN: the admin Tabs from the sidebar's identity row — its first stop,
      // the link home — and deliberately the starting point (see `-008`, which
      // owns the document's actual first stop).
      //
      // The search control sits in the sticky header, so the identity row is the
      // sidebar stop that precedes the navigation. Located by its accessible name
      // rather than its position: the name opens with the visible app name and ends
      // with the job, "Console home" (WCAG 2.5.3, label in name).
      const home = page.getByTestId('admin-sidebar').getByRole('link', { name: /Console home$/ })
      await home.focus()
      await expect(home).toBeFocused()
      await page.keyboard.press('Tab')

      // THEN: focus lands on a focusable element still within the sidebar —
      // the navigation that follows the identity row, not the page body
      const focusedInSidebar = await page.evaluate(() => {
        const active = document.activeElement
        return Boolean(active?.closest('[data-testid="admin-sidebar"]')) && active !== document.body
      })
      expect(focusedInSidebar).toBe(true)
    }
  )

  /**
   * THE HEADING NOBODY CAN SEE, AND WHY `toBeVisible()` IS THE WRONG QUESTION.
   *
   * The console draws ONE header row — the 48px chrome bar, whose last crumb is
   * the page's own name. No title block restates that word below it: on those pages the
   * `h1` sits in an `sr-only` wrapper, in the accessibility tree and not drawn.
   *
   * `sr-only` is a 1px CLIP, not `display: none`. The wrapper is 1x1 with `overflow:
   * hidden`, and `getByRole('heading', { name: 'Runs' }).isVisible()` answers **true**.
   * So an `await expect(page.getByRole('heading', …)).toBeVisible()` on a data surface
   * passes while asserting nothing about what a reader can see.
   *
   * This spec asserts the claim that IS true and IS falsifiable: every console
   * surface exposes exactly one first-level heading, it is ATTACHED, and it
   * names the page. `toBeAttached()` rather than `toBeVisible()` says out loud
   * that the element is addressed as a document-structure fact rather than as
   * something anyone looks at. Where a surface's VISIBLE identity matters, the
   * thing to assert is the breadcrumb's `[aria-current="page"]` leaf, as every
   * per-surface spec does.
   */
  test(
    'ADMIN-DASHBOARD-A11Y-KEYBOARD-007: every console surface exposes exactly ONE h1 naming the page — attached and in the accessibility tree, whether or not it is drawn',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin on the console
      await startServerWithSchema(a11yApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN/THEN: one surface of each heading convention is visited.
      //
      // Three rows rather than one, because the console holds three shapes and
      // a single sample would prove whichever one it happened to pick:
      //   - `/_admin` DRAWS its `h1` — the landing page, headed by its name,
      //     Overview, with the greeting on the line beneath it.
      //   - `/_admin/users` CLIPS its `h1` (a data surface, via `pageHeading`)
      //   - `/_admin/api` DRAWS its `h1` (a Developers surface)
      // The contract is identical across all three and the rendering is not,
      // which is exactly why it is asserted on the document rather than on the
      // pixels — `toBeAttached()`, never `toBeVisible()`, even for the two that
      // genuinely draw.
      for (const [path, title] of [
        ['/_admin', 'Overview'],
        ['/_admin/users', 'Users'],
        ['/_admin/api', 'API'],
      ] as const) {
        await page.goto(path)
        const h1 = page.getByRole('heading', { level: 1 })
        await expect(h1, `${path} h1 count`).toHaveCount(1)
        await expect(h1, `${path} h1 attached`).toBeAttached()
        await expect(h1, `${path} h1 text`).toHaveText(title)
      }
    }
  )

  test(
    'ADMIN-DASHBOARD-A11Y-KEYBOARD-012: every console page draws exactly one h1 a sighted operator can read — data pages included',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin of an app reaching every console page family
      await startServerWithSchema(everyFamilyApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      for (const [path, name] of HEADED_CONSOLE_ROUTES) {
        // WHEN: the admin opens the page
        await page.goto(path)
        const h1 = page.getByRole('heading', { level: 1 })

        // THEN: it has exactly one first-level heading, naming the page
        await expect(h1, `${path} h1 count`).toHaveCount(1)
        await expect(h1, `${path} h1 text`).toHaveText(name)

        // AND: the heading is DRAWN. `toBeVisible()` is true of an `sr-only`
        // heading — a 1px clip, not `display: none` — so its box is measured:
        // a clipped one is a 1px sliver, a drawn one is as wide as its words.
        const box = await h1.boundingBox()
        expect(
          box?.width ?? 0,
          `${path}: the h1 is clipped to assistive technology`
        ).toBeGreaterThan(8)
        expect(
          box?.height ?? 0,
          `${path}: the h1 is clipped to assistive technology`
        ).toBeGreaterThan(8)
      }
    }
  )

  test(
    'ADMIN-DASHBOARD-A11Y-KEYBOARD-008: the skip link is still the first Tab stop and lands in main, past the chrome bar, where the page heading says where the reader is',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin on a Data surface
      await startServerWithSchema(a11yApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin/users')

      // WHEN: the reader Tabs once from the top of the document
      //
      // ─── WHY THE FIRST STOP IS ASSERTED ───
      //
      // The chrome bar is ONE element carrying its own padding, and an edit to its
      // boxes is the kind that reorders a document. The skip link is the affordance
      // whose whole value is being reachable BEFORE everything else. Nothing else in
      // this file would notice if it had ended up after the sidebar: `-003` starts its
      // Tab run from the sidebar's identity row, deliberately, so it never observes the
      // document's first stop at all.
      await page.keyboard.press('Tab')

      // THEN: the first stop is the skip link, pointing at the main region.
      const firstStop = await page.evaluate(() => {
        const active = document.activeElement
        return { tag: active?.tagName ?? null, href: active?.getAttribute('href') ?? null }
      })
      expect(firstStop.tag).toBe('A')
      expect(firstStop.href).toBe('#main-content')

      // AND: the target it names exists and IS the main landmark. A skip link
      // pointing at an absent id is a silent no-op — focus stays where it was,
      // and the reader cannot tell that from a slow page.
      await expect(page.locator('#main-content')).toHaveCount(1)
      await expect(page.getByRole('main')).toHaveAttribute('id', 'main-content')

      // AND: the chrome bar sits BEFORE that region and outside it.
      // The page names its own main region beside its sidebar
      // and header, and the skip link moves focus past the sidebar AND the
      // header (APP-ACCESSIBILITY-CRITERIA-023, -024: the bar's breadcrumb is a
      // navigation landmark, and main holds none). What tells a reader landing in main
      // where they are is the page's own heading, which sits inside main.
      const placement = await page.evaluate(() => {
        const bar = document.querySelector('[data-testid="design-system-topbar"]')
        const main = document.querySelector('#main-content')
        const heading = document.querySelector('h1')
        return {
          drawn: bar !== null && main !== null && heading !== null,
          barInsideMain: bar !== null && main !== null && main.contains(bar),
          barBeforeMain:
            bar !== null &&
            main !== null &&
            (bar.compareDocumentPosition(main) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
          headingInsideMain: heading !== null && main !== null && main.contains(heading),
        }
      })
      expect(placement.drawn, 'the bar, main and the page heading are all drawn').toBe(true)
      expect(placement.barInsideMain).toBe(false)
      expect(placement.barBeforeMain).toBe(true)
      expect(placement.headingInsideMain).toBe(true)
    }
  )

  // ==========================================================================
  // REGRESSION (@regression) — one optimized keyboard workflow.
  // ==========================================================================
  test(
    'ADMIN-DASHBOARD-A11Y-KEYBOARD-010: resuming an automation from the keyboard keeps the focus in its catalogue row once the grid is read again',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin on the automations catalogue, the weekly report paused,
      // and the keyboard focus on its row's action menu — the row's actions are
      // the items of one `…` menu (the library row-actions block)
      await startServerWithSchema(rowActionApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const paused = await page.request.post('/api/admin/automations/weekly-report/pause')
      expect(paused.status()).toBe(200)
      await page.goto('/_admin/runs?tab=automations')
      const row = page
        .getByRole('row')
        .filter({ hasText: /weekly-report|Weekly report/ })
        .first()
      await expect(row).toContainText('Paused')
      const trigger = row.locator('[data-row-actions-trigger]').first()
      await trigger.focus()
      // CONTROL: the focus starts on the row's own menu trigger
      await expect(trigger).toBeFocused()

      // WHEN: they open the menu from the keyboard, move to Resume and press
      // Enter, and the resume is accepted
      await page.keyboard.press('Enter')
      const resume = page.getByRole('menu').getByRole('menuitem', { name: 'Resume', exact: true })
      await expect(resume).toBeVisible()
      await resume.focus()
      await page.keyboard.press('Enter')

      // THEN: the catalogue has been read again — the row no longer reads Paused …
      await expect(row).not.toContainText('Paused')
      // … and the focus is still inside that row, not on the page body. Read
      // BEFORE the menus are opened again below, which would move it.
      await expect
        .poll(() =>
          page.evaluate(
            () =>
              document.activeElement
                ?.closest('tr, [role="row"]')
                ?.textContent?.includes('Weekly report') ?? false
          )
        )
        .toBe(true)
      // AND: the row's menu now offers Pause and no longer Resume
      const offered = await rowActionNames(row)
      expect(offered).toContain('Pause')
      expect(offered).not.toContain('Resume')
    }
  )

  test(
    'ADMIN-DASHBOARD-A11Y-KEYBOARD-REGRESSION: ⌘K and the search button both open the palette with focus in its input, and Tab reaches the sidebar',
    { tag: ['@regression', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      test.setTimeout(60_000)

      await test.step('ADMIN-DASHBOARD-A11Y-KEYBOARD-001: ⌘K opens the palette with focus in its input', async () => {
        // No AI provider: step -009 below counts the palette triggers on a host with no
        // AI provider.
        await startServerWithSchema(a11yApp, { adminBootstrap: ADMIN, ...NO_AI_PROVIDER })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await page.goto('/_admin')
        await page.keyboard.press('ControlOrMeta+k')
        const palette = page.getByRole('dialog', { name: 'Search' })
        await expect(palette).toBeVisible()
        await expect(palette.getByRole('combobox')).toBeFocused()
      })

      // -004 / -005: the regression exercises the pointer path as well as the shortcut.
      // Every header-trigger locator below is scoped to the header's end slot with an
      // anchored name pattern: `{ name }` matches the accessible name as a SUBSTRING,
      // so a bare `'Search'` would also match any later control whose name merely
      // contains the word.
      const headerSearch = page
        .getByTestId('chrome-end')
        .getByRole('button', { name: /^Search…?$/ })

      await test.step('ADMIN-DASHBOARD-A11Y-KEYBOARD-004: clicking the header search button opens the palette too', async () => {
        await page.keyboard.press('Escape')
        await expect(page.getByRole('dialog', { name: 'Search' })).toHaveCount(0)
        await headerSearch.click()
        const palette = page.getByRole('dialog', { name: 'Search' })
        await expect(palette).toBeVisible()
        await expect(palette.getByRole('combobox')).toBeFocused()
      })

      await test.step('ADMIN-DASHBOARD-A11Y-KEYBOARD-005: the trigger is bound by data attribute, not by copy', async () => {
        await page.keyboard.press('Escape')
        const trigger = page.locator('[data-testid="chrome-end"] [data-command-palette-trigger]')
        await expect(trigger).toHaveCount(1)
        await trigger.click()
        await expect(page.getByRole('dialog', { name: 'Search' })).toBeVisible()
      })

      await test.step("ADMIN-DASHBOARD-A11Y-KEYBOARD-009: Welcome carries one palette trigger, the shell's, and no search box of its own", async () => {
        await page.keyboard.press('Escape')
        await expect(page.locator('[data-command-palette-trigger]')).toHaveCount(1)
        await expect(page.getByRole('button', { name: /^Search…?$/ })).toHaveCount(1)
        await expect(page.getByRole('button', { name: 'Search the app', exact: true })).toHaveCount(
          0
        )
      })

      await test.step('ADMIN-DASHBOARD-A11Y-KEYBOARD-003: Tab moves focus into the sidebar', async () => {
        await page.keyboard.press('Escape')
        const home = page.getByTestId('admin-sidebar').getByRole('link', { name: /Console home$/ })
        await home.focus()
        await page.keyboard.press('Tab')
        const focusedInSidebar = await page.evaluate(() =>
          Boolean(document.activeElement?.closest('[data-testid="admin-sidebar"]'))
        )
        expect(focusedInSidebar).toBe(true)
      })

      await test.step('ADMIN-DASHBOARD-A11Y-KEYBOARD-008: the skip link is the first Tab stop, names the main region, and skips the chrome bar', async () => {
        // Re-navigate so focus starts from the top of a fresh document — the
        // previous step left focus inside the sidebar, and Tab from there would
        // measure the middle of the order rather than its start.
        await page.goto('/_admin/users')
        await page.keyboard.press('Tab')
        const firstStop = await page.evaluate(() => ({
          tag: document.activeElement?.tagName ?? null,
          href: document.activeElement?.getAttribute('href') ?? null,
        }))
        expect(firstStop.tag).toBe('A')
        expect(firstStop.href).toBe('#main-content')
        await expect(page.getByRole('main')).toHaveAttribute('id', 'main-content')
        const placement = await page.evaluate(() => {
          const bar = document.querySelector('[data-testid="design-system-topbar"]')
          const main = document.querySelector('#main-content')
          const heading = document.querySelector('h1')
          return {
            barInsideMain: bar !== null && main !== null && main.contains(bar),
            barBeforeMain:
              bar !== null &&
              main !== null &&
              (bar.compareDocumentPosition(main) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
            headingInsideMain: heading !== null && main !== null && main.contains(heading),
          }
        })
        expect(placement).toEqual({
          barInsideMain: false,
          barBeforeMain: true,
          headingInsideMain: true,
        })
      })

      await test.step('ADMIN-DASHBOARD-A11Y-KEYBOARD-007: every surface exposes exactly one h1 naming the page, drawn or clipped', async () => {
        // `/_admin` is headed by its name, Overview, drawn rather than
        // clipped; the greeting sits on the line beneath it.
        for (const [path, title] of [
          ['/_admin', 'Overview'],
          ['/_admin/users', 'Users'],
          ['/_admin/api', 'API'],
        ] as const) {
          await page.goto(path)
          const h1 = page.getByRole('heading', { level: 1 })
          await expect(h1, `${path} h1 count`).toHaveCount(1)
          await expect(h1, `${path} h1 attached`).toBeAttached()
          await expect(h1, `${path} h1 text`).toHaveText(title)
        }
      })

      await test.step('ADMIN-DASHBOARD-A11Y-KEYBOARD-012: every console page draws exactly one h1 a sighted operator can read', async () => {
        await startServerWithSchema(everyFamilyApp, { freshDatabase: true, adminBootstrap: ADMIN })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        for (const [path, name] of HEADED_CONSOLE_ROUTES) {
          await page.goto(path)
          const h1 = page.getByRole('heading', { level: 1 })
          await expect(h1, `${path} h1 count`).toHaveCount(1)
          await expect(h1, `${path} h1 text`).toHaveText(name)
          const box = await h1.boundingBox()
          expect(box?.width ?? 0, `${path}: the h1 is clipped`).toBeGreaterThan(8)
          expect(box?.height ?? 0, `${path}: the h1 is clipped`).toBeGreaterThan(8)
        }
      })

      await test.step('ADMIN-DASHBOARD-A11Y-KEYBOARD-010: a catalogue row action pressed from the keyboard keeps the focus in its row', async () => {
        await startServerWithSchema(rowActionApp, { freshDatabase: true, adminBootstrap: ADMIN })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        expect(
          (await page.request.post('/api/admin/automations/weekly-report/pause')).status()
        ).toBe(200)
        await page.goto('/_admin/runs?tab=automations')
        const row = page
          .getByRole('row')
          .filter({ hasText: /weekly-report|Weekly report/ })
          .first()
        await expect(row).toContainText('Paused')
        await row.locator('[data-row-actions-trigger]').first().focus()
        await page.keyboard.press('Enter')
        const resume = page.getByRole('menu').getByRole('menuitem', { name: 'Resume', exact: true })
        await expect(resume).toBeVisible()
        await resume.focus()
        await page.keyboard.press('Enter')
        await expect(row).not.toContainText('Paused')
        await expect
          .poll(() =>
            page.evaluate(
              () =>
                document.activeElement
                  ?.closest('tr, [role="row"]')
                  ?.textContent?.includes('Weekly report') ?? false
            )
          )
          .toBe(true)
        expect(await rowActionNames(row)).toContain('Pause')
      })

      // ── Story: ADMIN-DASHBOARD-A11Y-KEYBOARD-REGRESSION-2 ──
      {
        await test.step('ADMIN-DASHBOARD-A11Y-KEYBOARD-REGRESSION-2: the palette announces a single accessible name — ADMIN-DASHBOARD-A11Y-KEYBOARD-006: the dialog aria-label is exactly "Search"', async () => {
          await startServerWithSchema(a11yApp, { freshDatabase: true, adminBootstrap: ADMIN })
          await signIn({ email: ADMIN.email, password: ADMIN.password })
          await page.goto('/_admin')
          await page.keyboard.press('ControlOrMeta+k')
          const palette = page.getByRole('dialog', { name: 'Search' })
          await expect(palette).toBeVisible()
          await expect(palette).toHaveAttribute('aria-label', 'Search')
        })
      }

      // ── Story: ADMIN-DASHBOARD-A11Y-KEYBOARD-CONFIG-REGRESSION ──
      {
        await test.step('ADMIN-DASHBOARD-A11Y-KEYBOARD-CONFIG-REGRESSION: the admin keyboard chrome is config-native — ⌘K opens the platform palette (focus in input) and the operator menu is a keyboard-operable config dropdown-menu — ADMIN-DASHBOARD-A11Y-KEYBOARD-CONFIG-001: ⌘K opens the config-native command-palette (focused search field), bespoke island gone', async () => {
          await startServerWithSchema(a11yApp, { freshDatabase: true, adminBootstrap: ADMIN })
          await signIn({ email: ADMIN.email, password: ADMIN.password })
          await page.goto('/_admin')
          await expect(page.locator('[data-island="admin-command-palette"]')).toHaveCount(0)
          await expect(page.locator('[data-command-palette-config]')).toHaveCount(1)
          await page.keyboard.press('ControlOrMeta+k')
          const palette = page.getByRole('dialog', { name: 'Search' })
          await expect(palette).toBeVisible()
          await expect(palette.getByRole('combobox')).toBeFocused()
        })

        await test.step('ADMIN-DASHBOARD-A11Y-KEYBOARD-CONFIG-002: the operator menu is a keyboard-operable config dropdown-menu with a Sign out auth(logout) item', async () => {
          await page.keyboard.press('Escape')
          const operatorMenu = page.locator('[data-component-type="dropdown-menu"]')
          await expect(operatorMenu).toBeVisible()
          const trigger = operatorMenu.getByRole('button').first()
          await expect(trigger).toBeEnabled()
          await trigger.focus()
          await page.keyboard.press('Enter')
          await expect(page.getByRole('menuitem', { name: 'Sign out' })).toBeVisible()
          await expect(page.getByRole('menuitem', { name: 'My profile' })).toBeVisible()
        })
      }

      // ── Story: ADMIN-DASHBOARD-A11Y-KEYBOARD-011 ──
      {
        await test.step('ADMIN-DASHBOARD-A11Y-KEYBOARD-011: the records grid offers named sort buttons, and none while empty', async () => {
          await startServerWithSchema(a11yApp, { freshDatabase: true, adminBootstrap: ADMIN })
          await signIn({ email: ADMIN.email, password: ADMIN.password })
          await page.goto('/_admin/records/contacts')
          await expect(page.getByText('Contacts has no records yet', { exact: true })).toBeVisible()
          await expect(page.getByRole('columnheader').getByRole('button')).toHaveCount(0)
          await page.request.post('/api/tables/contacts/records', {
            data: { email: 'noor@example.com' },
          })
          await page.goto('/_admin/records/contacts')
          const header = page.locator('th[aria-sort], [role="columnheader"][aria-sort]').first()
          await expect(header.getByRole('button')).toHaveAccessibleName(
            (await header.innerText()).trim()
          )
        })
      }
    }
  )
})

/**
 * The dashboard's keyboard chrome is expressed with Sovrium's own config components, on two
 * surfaces:
 *
 * 1. ⌘K palette OPEN. The platform synthesizes a `command-palette` (US-PAGES-COMMAND-PALETTE;
 *    `palette.enabled`, default-on) that opens a `role="dialog"` ("Search") with a focused
 *    `role="combobox"` search field on ⌘K. The admin shell's palette IS that component, in
 *    admin mode: it emits the `data-command-palette-config` marker and hosts the admin
 *    cross-entity search island. Its RESULTS surface is specified in the `-SYSTEM-*` block of
 *    `global-search.spec.ts`: a `table` bound to a named `app.systemSources` entry over
 *    `/api/admin/search`.
 *
 * 2. Operator profile menu — a config `dropdown-menu` (`DropdownMenuTypeLiteral` +
 *    `MenuItemSchema` + `ActionSchema`). The operator-bar menu at the sidebar foot is a
 *    `dropdown-menu` whose items are `navigate` links and a Sign out `auth` `method: logout`
 *    item — keyboard-operable (trigger focusable, Enter opens).
 *
 * The SPA partial-swap mechanism (`shell-spa.md`) and the persistent Data-nav sidebar chrome
 * (`data-nav.md`) are platform behaviour, with no config component to assert here.
 */
test.describe('US-ADMIN-CONSOLE-DASHBOARD-A11Y-KEYBOARD: keyboard chrome expressed with config components', () => {
  test(
    'ADMIN-DASHBOARD-A11Y-KEYBOARD-CONFIG-001: the admin ⌘K palette is the config-native command-palette — ⌘K opens a dialog with a focused search field and the bespoke admin-command-palette island is gone',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin on the shell of an auth app the dashboard auto-mounts on
      await startServerWithSchema(a11yApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin')

      // WHEN: the shell renders, it ships the platform's own command-palette (its SSR
      // config marker) and no palette island of its own
      await expect(page.locator('[data-island="admin-command-palette"]')).toHaveCount(0)
      await expect(page.locator('[data-command-palette-config]')).toHaveCount(1)

      // WHEN: the admin presses the command-palette shortcut
      await page.keyboard.press('ControlOrMeta+k')

      // THEN: the config-native palette opens a dialog with focus in its search field (a combobox)
      // (the cross-entity RESULTS binding is specified in global-search.spec.ts)
      const palette = page.getByRole('dialog', { name: 'Search' })
      await expect(palette).toBeVisible()
      await expect(palette.getByRole('combobox')).toBeFocused()
    }
  )

  test(
    'ADMIN-DASHBOARD-A11Y-KEYBOARD-CONFIG-002: the operator profile menu is a config dropdown-menu — keyboard-operable, with a Sign out auth(logout) item + link items, and the bespoke admin-profile-menu island is gone',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin on the shell
      await startServerWithSchema(a11yApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin')

      // WHEN: the operator menu at the sidebar foot renders — it is a config
      // dropdown-menu component (recognisable by its data-component-type host), NOT a
      // bespoke inline menu, proving the operator affordances are config-expressible
      // (MenuItem + Action).
      const operatorMenu = page.locator('[data-component-type="dropdown-menu"]')
      await expect(operatorMenu).toBeVisible()

      // WHEN: the admin focuses the menu trigger by keyboard and opens it with Enter
      // The host names the component before the island mounts (DEC-211), so wait
      // for the mounted trigger: the server-rendered placeholder is disabled.
      const trigger = operatorMenu.getByRole('button').first()
      await expect(trigger).toBeEnabled()
      await trigger.focus()
      await expect(trigger).toBeFocused()
      await page.keyboard.press('Enter')

      // THEN: the menu opens with the operator items keyboard-reachable — a
      // Sign out item (a config auth(logout) action) + the My profile link
      await expect(page.getByRole('menuitem', { name: 'Sign out' })).toBeVisible()
      await expect(page.getByRole('menuitem', { name: 'My profile' })).toBeVisible()
    }
  )
})

// ============================================================================
// The records grid's sort controls (ADMIN-DASHBOARD-A11Y-KEYBOARD-011)
//
// A sort control is a named button in the tab order, drawn only where there is something
// to order. The grid is the platform `table`, whose own criteria are
// APP-PAGES-DATATABLE-SORT-CONTROL-001 …
// -129; this holds the console's records grid that renders it. From the `sm`
// breakpoint up the records are a table (DEC-1689 point 6), so the sort is its
// column headers'; below it, the items' Sort by is the data table's own criterion.
// ============================================================================

test.describe('US-ADMIN-CONSOLE-DASHBOARD-A11Y-KEYBOARD: the records grid sort controls', () => {
  test(
    'ADMIN-DASHBOARD-A11Y-KEYBOARD-011: on the records grid each sortable column offers a sort button named exactly its column, reachable by Tab and pressed with Enter, and an empty grid offers none',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin on the contacts grid, before any contact exists
      await startServerWithSchema(a11yApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin/records/contacts')
      const sortable = page.locator('[role="columnheader"][aria-sort], th[aria-sort]')

      // THEN: with nothing to order, no header offers a sort button
      await expect(page.getByRole('columnheader').first()).toBeVisible()
      await expect(page.getByRole('columnheader').getByRole('button')).toHaveCount(0)

      // WHEN: two contacts exist, Noor first, and the grid is read again
      for (const email of ['noor@example.com', 'ada@example.com']) {
        const created = await page.request.post('/api/tables/contacts/records', {
          data: { email },
        })
        expect(created.status()).toBe(201)
      }
      await page.goto('/_admin/records/contacts')
      await expect(itemTitles(page)).toHaveText(['noor@example.com', 'ada@example.com'])

      // THEN: every sortable header holds one button named exactly as the
      // header is — never an unnamed glyph, never the action's words
      expect(await sortable.count()).toBeGreaterThan(0)
      for (const header of await sortable.all()) {
        const name = (await header.innerText()).trim()
        const button = header.getByRole('button')
        await expect(button).toHaveCount(1)
        await expect(button).toHaveAccessibleName(name)
      }

      // AND: the keyboard reaches the email column's button and Enter sorts it
      const email = sortable.filter({ hasText: /email/i }).first()
      const emailButton = email.getByRole('button')
      let reached = false
      for (let stop = 0; stop < 60 && !reached; stop += 1) {
        await page.keyboard.press('Tab')
        reached = await emailButton.evaluate((element) => document.activeElement === element)
      }
      expect(reached, 'no Tab stop lands on the email sort button').toBe(true)
      await page.keyboard.press('Enter')
      await expect(email).toHaveAttribute('aria-sort', /ascending|descending/)
    }
  )
})
