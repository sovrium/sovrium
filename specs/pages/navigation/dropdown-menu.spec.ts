/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, freshOnFirstBoot } from '@/specs/fixtures'
import { waitForIslandReady } from '@/specs/fixtures/island'
import type { ServerFixtures } from '@/specs/fixtures'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Dropdown Menu Component
 *
 * Canonical menu spec: exercises the existing `type: 'dropdown-menu'` schema + menu-island.tsx +
 * Base UI Menu primitive. Other menu variants (context-menu, menubar, navigation-menu) live in
 * their own component types + islands; this spec covers the dropdown variant.
 *
 * APP-PAGES-DROPDOWN-MENU-002: the island draws each item's icon (a Lucide icon name) and keyboard
 * shortcut.
 *
 * APP-PAGES-DROPDOWN-MENU-005: the SSR placeholder in
 * island-overlay-components.tsx carries the authored `props.className` (when
 * present) so a styled CTA trigger does not flash from unstyled placeholder
 * to styled trigger on hydration.
 *
 * APP-PAGES-DROPDOWN-MENU-006/007 (DEC-056): the label-trigger dropdown shows
 * a chevron affordance in BOTH the SSR placeholder and the hydrated island —
 * scoped to triggerLabel mode so the shared context-menu path is unaffected
 * (006); and the `popupVariant: 'inverted'` schema field renders a dark popup surface with inverted
 * item/highlight classes so the menu matches a near-black primary CTA trigger (007).
 *
 * APP-PAGES-DROPDOWN-MENU-008/009 (DEC-058): the `openOnHover` schema field opens the dropdown on
 * pointer hover in addition to click, and the pointer can travel from the trigger into the open
 * popup without it closing (008); and the shared chevron inherits `currentColor` (no hardcoded
 * muted tone) and rotates when the menu is open (009).
 */

/**
 * Bodies for APP-PAGES-DROPDOWN-MENU-005..009, hoisted to module scope so the
 * @regression test runs the SAME assertions as each @spec instead of a
 * paraphrase. Each boots its own schema — which is what a regression step is
 * allowed to do.
 */
interface SpecContext {
  readonly startServerWithSchema: ServerFixtures['startServerWithSchema']
  readonly page: Page
}

const runDropdown005 = async ({
  startServerWithSchema,
  page,
}: Pick<SpecContext, 'startServerWithSchema' | 'page'>): Promise<void> => {
  // GIVEN: a dropdown-menu styled as a primary call-to-action trigger
  await startServerWithSchema({
    name: 'test-app',
    pages: [
      {
        id: '1',
        name: 'home',
        path: '/',
        components: [
          {
            type: 'dropdown-menu',
            triggerLabel: 'Get started',
            props: {
              id: 'cta-trigger',
              className: 'bg-primary text-white rounded-full px-5 py-2',
            },
            menuItems: [
              { label: 'Start free trial', action: { type: 'navigate', path: '/signup' } },
              { label: 'Book a demo', action: { type: 'navigate', path: '/demo' } },
            ],
          },
        ],
      },
    ],
  })

  // WHEN: fetching the server-rendered HTML (pre-hydration markup)
  const response = await page.request.get('/')
  const html = await response.text()

  // THEN: the SSR trigger <button> itself carries the authored className
  // (in its class attribute — NOT merely serialized into data-island-props)
  // so the CTA does not flash from an unstyled placeholder to the styled
  // trigger when the island hydrates
  const ssrTriggerTag = html.match(/data-island="dropdown-menu"[\s\S]*?<button[^>]*>/)?.[0]
  const triggerClass = ssrTriggerTag?.match(/<button[^>]*class="([^"]*)"/)?.[1] ?? ''
  expect(triggerClass).toContain('rounded-full')
  expect(triggerClass).toContain('bg-primary')
}

const runDropdown006 = async ({
  startServerWithSchema,
  page,
}: Pick<SpecContext, 'startServerWithSchema' | 'page'>): Promise<void> => {
  // GIVEN: a page with a label-trigger dropdown-menu (Try Sovrium CTA) AND a
  // context-menu — they share the menu panel, but only the dropdown-menu has a
  // trigger button; the context-menu's trigger is the region its children draw
  await startServerWithSchema({
    name: 'test-app',
    pages: [
      {
        id: '1',
        name: 'home',
        path: '/',
        components: [
          {
            type: 'dropdown-menu',
            triggerLabel: 'Get started',
            props: { id: 'cta-trigger' },
            menuItems: [
              { label: 'Start free trial', action: { type: 'navigate', path: '/signup' } },
              { label: 'Book a demo', action: { type: 'navigate', path: '/demo' } },
            ],
          },
          {
            type: 'context-menu',
            props: { id: 'ctx-area' },
            children: [{ type: 'text', content: 'Right-click this note to copy or paste it' }],
            menuItems: [
              { label: 'Copy', icon: 'copy' },
              { label: 'Paste', icon: 'clipboard' },
            ],
          },
        ],
      },
    ],
  })

  // WHEN: the server-rendered HTML is fetched (pre-hydration markup)
  const response = await page.request.get('/')
  const html = await response.text()

  // THEN: the dropdown-menu SSR trigger button carries a chevron svg, so the
  // affordance is stable across hydration (no flash-in of a new indicator)
  const ssrTrigger = html.match(/data-island="dropdown-menu"[\s\S]*?<\/button>/)?.[0] ?? ''
  expect(ssrTrigger).toContain('<svg')

  // WHEN: the page hydrates
  await page.goto('/')
  await page
    .locator('[data-island="dropdown-menu"][data-island-ready]')
    .first()
    .waitFor({ state: 'attached' })
  await page
    .locator('[data-island="context-menu"][data-island-ready]')
    .first()
    .waitFor({ state: 'attached' })

  // THEN: the hydrated dropdown trigger shows a chevron next to its label
  await expect(page.locator('#cta-trigger svg').first()).toBeVisible()

  // AND: the context-menu draws its children as the region it is attached to,
  // with NO button and NO chevron — the affordance is scoped to label-trigger
  // mode and must not leak into the right-click region
  const ctxRegion = page.locator('[data-island="context-menu"] [data-slot="context-menu-trigger"]')
  await expect(ctxRegion.getByText('Right-click this note to copy or paste it')).toBeVisible()
  await expect(page.locator('[data-island="context-menu"] button')).toHaveCount(0)
  await expect(ctxRegion.locator('svg')).toHaveCount(0)
}

const runDropdown007 = async ({
  startServerWithSchema,
  page,
}: Pick<SpecContext, 'startServerWithSchema' | 'page'>): Promise<void> => {
  // GIVEN: a dropdown-menu styled as a near-black primary CTA whose popup is
  // configured to match the trigger via popupVariant: 'inverted'
  await startServerWithSchema({
    name: 'test-app',
    pages: [
      {
        id: '1',
        name: 'home',
        path: '/',
        components: [
          {
            type: 'dropdown-menu',
            triggerLabel: 'Get started',
            popupVariant: 'inverted',
            props: {
              id: 'cta-trigger',
              className: 'bg-primary text-primary-foreground rounded-full px-5 py-2',
            },
            menuItems: [
              { label: 'Start free trial', action: { type: 'navigate', path: '/signup' } },
              { label: 'Book a demo', action: { type: 'navigate', path: '/demo' } },
            ],
          },
        ],
      },
    ],
  })

  // WHEN: the menu opens
  await page.goto('/')
  await page
    .locator('[data-island="dropdown-menu"][data-island-ready]')
    .first()
    .waitFor({ state: 'attached' })
  await page.locator('#cta-trigger').click()

  // THEN: the popup surface is inverted — it uses the near-black primary tone
  // (matching the CTA trigger) rather than the default raised light surface
  const popup = page.getByRole('menu').first()
  await expect(popup).toBeVisible()
  const popupClass = (await popup.getAttribute('class')) ?? ''
  expect(popupClass).toMatch(/sv-primary|bg-primary/)

  // AND: the menu items carry inverted (light-on-dark) text so they read on
  // the dark surface, at rest and in the data-[highlighted] hover/focus state alike
  const firstItem = page.getByRole('menuitem').first()
  const itemClass = (await firstItem.getAttribute('class')) ?? ''
  expect(itemClass).toMatch(/sv-primary-fg|text-primary-foreground/)
}

const runDropdown008 = async ({
  startServerWithSchema,
  page,
}: Pick<SpecContext, 'startServerWithSchema' | 'page'>): Promise<void> => {
  // GIVEN: a label-trigger dropdown-menu configured openOnHover:true
  await startServerWithSchema({
    name: 'test-app',
    pages: [
      {
        id: '1',
        name: 'home',
        path: '/',
        components: [
          {
            type: 'dropdown-menu',
            triggerLabel: 'Get started',
            openOnHover: true,
            props: { id: 'cta-trigger' },
            menuItems: [
              { label: 'Start free trial', action: { type: 'navigate', path: '/signup' } },
              { label: 'Book a demo', action: { type: 'navigate', path: '/demo' } },
            ],
          },
        ],
      },
    ],
  })

  // WHEN: the page hydrates
  await page.goto('/')
  await page
    .locator('[data-island="dropdown-menu"][data-island-ready]')
    .first()
    .waitFor({ state: 'attached' })

  // WHEN: the user HOVERS the trigger (no click)
  await page.locator('#cta-trigger').hover()

  // THEN: the popup opens on hover alone
  const trialItem = page.getByRole('menuitem', { name: 'Start free trial' })
  await expect(trialItem).toBeVisible()

  // AND: the pointer can travel from the trigger into the open popup WITHOUT
  // it closing (exercises the hover close-delay)
  await trialItem.hover()
  await expect(trialItem).toBeVisible()

  // AND: click still opens/closes — Escape closes it, a click re-opens it
  await page.keyboard.press('Escape')
  await expect(trialItem).toBeHidden()
  await page.locator('#cta-trigger').click()
  await expect(trialItem).toBeVisible()
}

const runDropdown009 = async ({
  startServerWithSchema,
  page,
}: Pick<SpecContext, 'startServerWithSchema' | 'page'>): Promise<void> => {
  // GIVEN: a label-trigger dropdown-menu (Get started CTA)
  await startServerWithSchema({
    name: 'test-app',
    pages: [
      {
        id: '1',
        name: 'home',
        path: '/',
        components: [
          {
            type: 'dropdown-menu',
            triggerLabel: 'Get started',
            props: { id: 'cta-trigger' },
            menuItems: [
              { label: 'Start free trial', action: { type: 'navigate', path: '/signup' } },
              { label: 'Book a demo', action: { type: 'navigate', path: '/demo' } },
            ],
          },
        ],
      },
    ],
  })

  // WHEN: the page hydrates
  await page.goto('/')
  await page
    .locator('[data-island="dropdown-menu"][data-island-ready]')
    .first()
    .waitFor({ state: 'attached' })

  // THEN: the chevron next to the label inherits the trigger's text color and carries the
  // rotate-on-open binding so it flips when the popup is open
  const trigger = page.locator('#cta-trigger')
  const chevron = trigger.locator('svg').first()
  await expect(chevron).toBeVisible()
  const chevronClass = (await chevron.getAttribute('class')) ?? ''
  expect(chevronClass).not.toContain('text-muted-foreground')
  expect(chevronClass).toMatch(/group-data-\[popup-open\]:rotate-180|rotate-180/)

  // WHEN: the dropdown opens
  await trigger.click()
  await expect(page.getByRole('menuitem', { name: 'Start free trial' })).toBeVisible()

  // THEN: Base UI marks the trigger open (data-popup-open), which drives the
  // group-data rotation on the chevron
  await expect(trigger).toHaveAttribute('data-popup-open', /.*/)
}

/** The features a page's runtime loader asks for (`data-sovrium-runtime`), if it has one. */
const runtimeOf = (html: string): string | undefined =>
  /<script\b[^>]*\bdata-sovrium-runtime="([^"]*)"/.exec(html)?.[1]

const runDropdown010 = async ({
  startServerWithSchema,
  page,
}: Pick<SpecContext, 'startServerWithSchema' | 'page'>): Promise<void> => {
  // GIVEN: two pages — one whose only interactive component is a dropdown-menu,
  // and one that is interactive by a route this gate serves.
  //
  // The second page is the anti-vacuity control and it is not optional. An
  // absence assertion on the first page alone passes just as happily on a build
  // that never emits `/assets/client.js` for anything, which is a different bug
  // and would leave this criterion asserting nothing. `$session.` in `content`
  // is `componentIsSessionBound`, one of the non-type routes into the same gate.
  await startServerWithSchema({
    name: 'test-app',
    pages: [
      {
        name: 'menu',
        path: '/menu',
        meta: { lang: 'en-US', title: 'Menu', description: 'A dropdown and nothing else' },
        components: [
          {
            type: 'dropdown-menu',
            triggerLabel: 'Get started',
            props: { id: 'only-trigger' },
            menuItems: [
              { label: 'Start free trial', action: { type: 'navigate', path: '/signup' } },
            ],
          },
        ],
      },
      {
        name: 'session',
        path: '/session',
        meta: { lang: 'en-US', title: 'Session', description: 'Session-bound text' },
        components: [{ type: 'text', content: 'Hello $session.email' }],
      },
    ],
  })

  // WHEN: the dropdown page is served
  const menuHtml = await (await page.request.get('/menu')).text()

  // THEN — POSITIVE CONTROL: it DOES get a runtime, so the absence below is
  // about WHICH bundle rather than about a page that emitted no script.
  // `dropdown-menu` is in `ISLAND_COMPONENT_TYPES`, so `hasIslandComponents`
  // fires and the island entry is injected.
  expect(menuHtml, 'the dropdown page shipped no island runtime at all').toContain(
    '/assets/islands/'
  )

  // AND — THE CLAIM. It does NOT get the vanilla runtime, because nothing in
  // that bundle serves a menu. Every app page carries the runtime's loader for
  // in-page navigation (`data-sovrium-runtime="navigation"`); the claim is that
  // the menu page's loader asks for that alone, never `core`, the vanilla runtime.
  expect(
    runtimeOf(menuHtml),
    'a dropdown-menu page loads the core runtime — has INTERACTIVE_COMPONENT_TYPES been "repaired" by renaming its dead `dropdown` entry instead of deleting it?'
  ).toBe('navigation')

  // AND — THE ANTI-VACUITY CONTROL. The same build DOES ask for `core` when a
  // page actually needs it, so the absence above discriminates.
  const sessionHtml = await (await page.request.get('/session')).text()
  expect(
    runtimeOf(sessionHtml),
    'no page loads the core runtime at all — the absence asserted above proves nothing'
  ).toMatch(/\bcore\b/)
}

/**
 * ─── THE TOGGLE ITEM (011 … 014) ────────────────────────────────────────────
 *
 * A menu row may declare `toggle: checked` / `toggle: unchecked`, which makes
 * it a two-state item. The switch belongs on the right of its row, beside the label and never below
 * it.
 *
 * The four criteria split the claim into the parts that can fail separately:
 * that the row IS a toggle at all (011), that its switch sits right of the
 * label on one line (012), that pressing it changes the state and nothing else
 * (013), and that the other two menu types sharing `MenuItemSchema` get the
 * same row (014).
 */

/** The item list every toggle criterion boots: one toggle, one ordinary item. */
const TOGGLE_ITEMS = [
  { label: 'Edit', icon: 'pencil', shortcut: 'Ctrl+E' },
  { label: 'Show archived', icon: 'archive', toggle: 'unchecked' },
] as const

/** A page carrying one label-trigger dropdown whose second row is a toggle. */
const toggleSchema = {
  name: 'test-app',
  pages: [
    {
      id: '1',
      name: 'toolbar',
      path: '/toggles',
      components: [
        {
          type: 'dropdown-menu',
          triggerLabel: 'View',
          props: { id: 'toggle-trigger' },
          menuItems: TOGGLE_ITEMS,
        },
      ],
    },
  ],
} as const

/** Open the dropdown on `/toggles` once the island has mounted. */
const openToggleMenu = async (page: Page): Promise<void> => {
  await page.goto('/toggles')
  await page
    .locator('[data-island="dropdown-menu"][data-island-ready]')
    .first()
    .waitFor({ state: 'attached' })
  await page.locator('#toggle-trigger').click()
}

const expectDropdown011 = async ({
  startServerWithSchema,
  page,
}: Pick<SpecContext, 'startServerWithSchema' | 'page'>): Promise<void> => {
  // GIVEN: a dropdown whose second row declares `toggle: unchecked`
  await startServerWithSchema(toggleSchema)

  // WHEN: the menu is opened
  await openToggleMenu(page)

  // THEN — THE CONTROL, FIRST. The ordinary row beside it is still a plain
  // menu item, so the claim below is about the toggle and not about the menu
  // having changed shape.
  await expect(page.getByRole('menuitem', { name: 'Edit' })).toBeVisible()

  // AND — THE TOGGLE ROW ANNOUNCES ITSELF AS ONE. `menuitemcheckbox` is the
  // ARIA role for a menu entry that holds a state; a screen reader given
  // `menuitem` is told the row performs an action and never told it is on.
  const toggle = page.getByRole('menuitemcheckbox', { name: 'Show archived' })
  await expect(toggle).toBeVisible()

  // AND — IT SAYS WHICH WAY IT IS. `toggle: unchecked` is the authored start.
  await expect(toggle).toHaveAttribute('aria-checked', 'false')

  // AND — THE ORDINARY ROW DID NOT BECOME ONE. Without this, an island that
  // gave every row the checkbox role would satisfy everything above.
  await expect(
    page.getByRole('menuitemcheckbox'),
    'more than one row is a checkbox item — the plain `Edit` row became one too'
  ).toHaveCount(1)
}

const expectDropdown012 = async ({
  startServerWithSchema,
  page,
}: Pick<SpecContext, 'startServerWithSchema' | 'page'>): Promise<void> => {
  // GIVEN: the same dropdown, whose toggle row also carries an icon
  await startServerWithSchema(toggleSchema)

  // WHEN: the menu is opened
  await openToggleMenu(page)

  const row = page.getByRole('menuitemcheckbox', { name: 'Show archived' })
  await expect(row).toBeVisible()

  const [switchBox, labelBox, iconBox] = await Promise.all([
    row.locator('[data-testid="menu-item-toggle"]').boundingBox(),
    row.getByText('Show archived', { exact: true }).boundingBox(),
    row.locator('[data-testid="menu-item-icon-archive"]').boundingBox(),
  ])

  // THEN — THE CONTROL, FIRST: every box was measured. A `null` box reads as
  // "not laid out", and three of those would make every comparison below
  // compare nothing.
  expect(switchBox, 'the toggle row draws no switch at all').not.toBeNull()
  expect(labelBox, 'the toggle row draws no label').not.toBeNull()
  expect(iconBox, 'the toggle row draws no icon — the control below cannot run').not.toBeNull()
  if (!switchBox || !labelBox || !iconBox) return
  expect(switchBox.width, 'the switch has no width').toBeGreaterThan(0)
  expect(labelBox.width, 'the label has no width').toBeGreaterThan(0)

  // AND — THE INSTRUMENT DISCRIMINATES. The icon is the one part of this row
  // that is SUPPOSED to sit left of the label, so reading it with the same two
  // numbers proves the comparison can tell one side from the other. Without
  // it, a page that stacked everything at x=0 would pass the claim below by
  // arithmetic rather than by layout.
  expect(
    iconBox.x + iconBox.width,
    `the icon ends at ${String(iconBox.x + iconBox.width)} but the label starts at ${String(labelBox.x)} — left and right are not being measured`
  ).toBeLessThanOrEqual(labelBox.x + 1)

  // AND — THE SWITCH IS ON THE RIGHT. Stated as geometry: the switch begins at or after the label
  // ends.
  expect(
    switchBox.x,
    `the switch starts at x=${String(switchBox.x)} but the label ends at x=${String(labelBox.x + labelBox.width)} — it is not to the right of the label`
  ).toBeGreaterThanOrEqual(labelBox.x + labelBox.width)

  // AND — ON THE SAME LINE. This is the other half of "beside, not below": the
  // switch's vertical midpoint falls inside the label's own vertical extent,
  // which a stacked row cannot satisfy however wide it is.
  const switchMidY = switchBox.y + switchBox.height / 2
  expect(
    switchMidY,
    `the switch's centre is at y=${String(switchMidY)}, outside the label's band ${String(labelBox.y)}…${String(labelBox.y + labelBox.height)} — it is rendering below the label`
  ).toBeGreaterThanOrEqual(labelBox.y)
  expect(switchMidY).toBeLessThanOrEqual(labelBox.y + labelBox.height)

  // AND — IT IS INSIDE ITS OWN ROW, not spilling past the popup edge.
  const rowBox = await row.boundingBox()
  expect(rowBox).not.toBeNull()
  if (!rowBox) return
  expect(
    switchBox.x + switchBox.width,
    'the switch extends past the right edge of its row'
  ).toBeLessThanOrEqual(rowBox.x + rowBox.width + 1)
}

const expectDropdown013 = async ({
  startServerWithSchema,
  page,
}: Pick<SpecContext, 'startServerWithSchema' | 'page'>): Promise<void> => {
  // GIVEN: the same dropdown, and a record of every request that is not a read
  await startServerWithSchema(toggleSchema)
  const writes: string[] = []
  page.on('request', (request) => {
    if (request.method() !== 'GET') writes.push(`${request.method()} ${request.url()}`)
  })

  // WHEN: the menu is opened and the toggle pressed
  await openToggleMenu(page)
  const row = page.getByRole('menuitemcheckbox', { name: 'Show archived' })
  await expect(row).toHaveAttribute('aria-checked', 'false')
  await row.click()

  // THEN: the state flipped
  await expect(row).toHaveAttribute('aria-checked', 'true')

  // AND — THE MENU IS STILL OPEN. A toggle that closes the menu makes turning
  // two settings on a two-click-plus-two-reopen job, which is why Base UI
  // defaults `closeOnClick` to false on a checkbox item. Read from the row
  // itself: it is only reachable while the popup is mounted and visible.
  await expect(row, 'the menu closed when the toggle was pressed').toBeVisible()

  // AND — IT FLIPS BACK, so the first flip was a toggle and not a one-way set.
  await row.click()
  await expect(row).toHaveAttribute('aria-checked', 'false')

  // AND — THE ORDINARY ROW IS STILL THERE AND STILL PLAIN: pressing the toggle
  // twice did not re-render the popup into something else.
  await expect(page.getByRole('menuitem', { name: 'Edit' })).toBeVisible()

  // AND — NOTHING WAS WRITTEN. DEC-150: this state lives in the reader's
  // browser. The guard is against the wrong implementation — wiring the row through the form-action
  // endpoint would give the same `aria-checked` and post on every press.
  expect(
    writes,
    `pressing a toggle item sent ${String(writes.length)} non-GET request(s): ${writes.join(', ')}`
  ).toEqual([])
}

const expectDropdown014 = async ({
  startServerWithSchema,
  page,
}: Pick<SpecContext, 'startServerWithSchema' | 'page'>): Promise<void> => {
  // GIVEN: the other two component types that share `MenuItemSchema`, each
  // with a toggle row. `context-menu` shares the menu panel with the dropdown
  // but has an island of its own; so does `menubar`, so neither is covered by
  // the other.
  await startServerWithSchema({
    name: 'test-app',
    pages: [
      {
        id: '1',
        name: 'surfaces',
        path: '/surfaces',
        components: [
          {
            type: 'context-menu',
            props: { id: 'ctx' },
            children: [{ type: 'text', content: 'Right-click the sheet for view options' }],
            menuItems: [{ label: 'Copy' }, { label: 'Show gridlines', toggle: 'checked' }],
          },
          {
            type: 'menubar',
            // `menus` goes in the props bag because that is where the SSR
            // renderer reads it from (`island-form-components.tsx`), even
            // though the schema declares it as a top-level field. Using the shape that is drawn
            // keeps the assertions below about the toggle.
            props: {
              id: 'bar',
              menus: [
                {
                  label: 'View',
                  items: [{ label: 'Zoom in' }, { label: 'Compact rows', toggle: 'unchecked' }],
                },
              ],
            },
          },
        ],
      },
    ],
  })
  await page.goto('/surfaces')

  // WHEN: the context menu is opened with a right click on its children
  await page.locator('[data-island="context-menu"][data-island-ready]').first().waitFor({
    state: 'attached',
  })
  await page
    .locator('[data-island="context-menu"] [data-slot="context-menu-trigger"]')
    .first()
    .click({ button: 'right' })

  // THEN: its toggle row is a checkbox item, started checked as authored
  const ctxToggle = page.getByRole('menuitemcheckbox', { name: 'Show gridlines' })
  await expect(ctxToggle).toBeVisible()
  await expect(ctxToggle).toHaveAttribute('aria-checked', 'true')

  // AND — THE CONTROL on this surface: the plain row beside it stayed plain.
  await expect(page.getByRole('menuitem', { name: 'Copy' })).toBeVisible()

  // AND — THE SWITCH IS ON THE RIGHT HERE TOO, which is the half a shared
  // island could still get wrong if the row were assembled per surface.
  const ctxSwitch = await ctxToggle.locator('[data-testid="menu-item-toggle"]').boundingBox()
  const ctxLabel = await ctxToggle.getByText('Show gridlines', { exact: true }).boundingBox()
  expect(ctxSwitch, 'the context-menu toggle row draws no switch').not.toBeNull()
  expect(ctxLabel).not.toBeNull()
  if (!ctxSwitch || !ctxLabel) return
  expect(ctxSwitch.x).toBeGreaterThanOrEqual(ctxLabel.x + ctxLabel.width)

  // WHEN: the menubar's own group is opened. It is a SECOND island with its
  // own row-rendering code, so it gets the capability only if it is taught.
  await page.keyboard.press('Escape')
  // No `data-island-ready` wait: the menubar placeholder draws two pulsing
  // blocks and no button at all, so the locator's own retry IS the wait for
  // hydration — and a menubar that never mounts fails here rather than later.
  await page.locator('[role="menubar"] [data-slot="menubar-trigger"]', { hasText: 'View' }).click()

  // THEN: its toggle row is a checkbox item too, with the switch on the right
  const barToggle = page.getByRole('menuitemcheckbox', { name: 'Compact rows' })
  await expect(barToggle).toBeVisible()
  await expect(barToggle).toHaveAttribute('aria-checked', 'false')
  const barSwitch = await barToggle.locator('[data-testid="menu-item-toggle"]').boundingBox()
  const barLabel = await barToggle.getByText('Compact rows', { exact: true }).boundingBox()
  expect(barSwitch, 'the menubar toggle row draws no switch').not.toBeNull()
  expect(barLabel).not.toBeNull()
  if (!barSwitch || !barLabel) return
  expect(barSwitch.x).toBeGreaterThanOrEqual(barLabel.x + barLabel.width)

  // AND — THE CONTROL: the menubar's own plain row stayed plain, so the
  // capability was added to the row that asked for it rather than to every row.
  await expect(page.getByRole('menuitem', { name: 'Zoom in' })).toBeVisible()
}

/**
 * APP-PAGES-DROPDOWN-MENU-015 — the HYDRATED trigger. -005 proves the authored
 * `className` reaches the server-rendered placeholder; the trigger the island mounts in its place
 * keeps that class (asserted as the control) and is as tall as the default buttons beside it, so a
 * row of actions does not end with one oversized control.
 */
const expectDropdown015 = async ({
  startServerWithSchema,
  page,
}: Pick<SpecContext, 'startServerWithSchema' | 'page'>): Promise<void> => {
  // GIVEN: a page heading's action row — a default button and a "More"
  // dropdown whose trigger is authored with a marker class
  await startServerWithSchema({
    name: 'test-app',
    pages: [
      {
        id: '1',
        name: 'projects',
        path: '/projects',
        components: [
          { type: 'button', props: { id: 'new-project' }, content: 'New project' },
          {
            type: 'dropdown-menu',
            triggerLabel: 'More',
            props: { id: 'more-actions', className: 'heading-more-trigger' },
            menuItems: [
              { label: 'Export', action: { type: 'navigate', path: '/projects/export' } },
              { label: 'Archive', action: { type: 'navigate', path: '/projects/archive' } },
            ],
          },
        ],
      },
    ],
  })

  // WHEN: the page loads and the dropdown island has mounted
  await page.goto('/projects')
  await waitForIslandReady(page, '[data-island="dropdown-menu"]')
  const trigger = page.getByRole('button', { name: 'More' })
  const button = page.getByRole('button', { name: 'New project' })

  // THEN (control): the mounted trigger still carries the authored class
  await expect(trigger).toHaveClass(/\bheading-more-trigger\b/)

  // AND: it is no taller than the default button beside it (1 px of rounding)
  const triggerBox = await trigger.boundingBox()
  const buttonBox = await button.boundingBox()
  expect(Math.abs((triggerBox?.height ?? 0) - (buttonBox?.height ?? 0))).toBeLessThanOrEqual(1)
}

/** A shop's order toolbar whose "More" menu holds one item per action type. */
const orderToolbarApp = {
  name: 'corner-bookshop',
  tables: [
    {
      name: 'orders',
      permissions: { read: 'all' },
      fields: [{ name: 'reference', type: 'single-line-text' }],
    },
    {
      name: 'audit_log',
      permissions: { read: 'all' },
      fields: [{ name: 'note', type: 'single-line-text' }],
    },
  ],
  automations: [
    {
      name: 'export-orders',
      trigger: { type: 'manual' },
      actions: [
        {
          name: 'noteExport',
          type: 'record',
          operator: 'create',
          props: { table: 'audit_log', data: { note: 'orders exported from the menu' } },
        },
      ],
    },
  ],
  pages: [
    {
      name: 'orders',
      path: '/orders',
      meta: { lang: 'en-GB', title: 'Orders', description: 'Open orders' },
      components: [
        {
          type: 'dropdown-menu',
          triggerLabel: 'More',
          props: { id: 'orders-more' },
          menuItems: [
            {
              label: 'Copy the shop link',
              action: { type: 'toast', message: 'Shop link copied', variant: 'success' },
            },
            {
              label: 'Export orders',
              action: { type: 'automation', name: 'export-orders' },
            },
            {
              label: 'Check for new orders',
              action: {
                type: 'fetch',
                method: 'GET',
                url: '/api/tables/orders/records',
                onSuccess: {
                  type: 'toast',
                  variant: 'success',
                  message: 'Orders are up to date',
                },
              },
            },
          ],
        },
      ],
    },
  ],
} as const

/** The two export formats an Export row holds, each raising its own toast. */
const EXPORT_FORMATS = [
  { label: 'As CSV', action: { type: 'toast', message: 'CSV export started' } },
  { label: 'As PDF', action: { type: 'toast', message: 'PDF export started' } },
] as const

/**
 * APP-PAGES-DROPDOWN-MENU-030 — an orders page whose dropdown menu, menu bar
 * and right-click sheet each hold an Export row with two formats under it,
 * written as the reference documents them (`children` on the row).
 */
const exportSubMenuApp = {
  name: 'corner-bookshop',
  pages: [
    {
      name: 'orders',
      path: '/orders',
      meta: { lang: 'en-GB', title: 'Orders', description: 'Open orders' },
      components: [
        {
          type: 'dropdown-menu',
          triggerLabel: 'Orders',
          menuItems: [
            { label: 'Export', children: EXPORT_FORMATS },
            { label: 'Refresh', action: { type: 'toast', message: 'Orders are up to date' } },
          ],
        },
        {
          type: 'menubar',
          menus: [{ label: 'File', items: [{ label: 'Export', children: EXPORT_FORMATS }] }],
        },
        {
          type: 'context-menu',
          children: [{ type: 'text', content: 'Right-click the order sheet to export it' }],
          menuItems: [{ label: 'Export', children: EXPORT_FORMATS }, { label: 'Copy' }],
        },
      ],
    },
  ],
} as const

/**
 * APP-PAGES-DROPDOWN-MENU-032 — a signed-in bookseller's Account menu whose
 * Settings row holds every kind of row a menu draws: a heading, a toggle, a
 * divider and a sign-out row.
 */
const accountSubMenuApp = {
  name: 'corner-bookshop',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  pages: [
    {
      name: 'orders',
      path: '/orders',
      meta: { lang: 'en-GB', title: 'Orders', description: 'Open orders' },
      components: [
        {
          type: 'dropdown-menu',
          triggerLabel: 'Account',
          menuItems: [
            {
              label: 'Settings',
              children: [
                { label: 'Display', heading: true },
                { label: 'Show archived', toggle: 'unchecked' },
                { separator: true },
                { label: 'Sign out', action: { type: 'auth', method: 'logout' } },
              ],
            },
            { label: 'Refresh', action: { type: 'toast', message: 'Orders are up to date' } },
          ],
        },
      ],
    },
  ],
} as const

/** The same menu with a sub-menu toggle written as a yes/no instead of its state word. */
const misspelledSubMenuToggleApp = {
  ...accountSubMenuApp,
  pages: [
    {
      ...accountSubMenuApp.pages[0],
      components: [
        {
          type: 'dropdown-menu',
          triggerLabel: 'Account',
          menuItems: [{ label: 'Settings', children: [{ label: 'Show archived', toggle: true }] }],
        },
      ],
    },
  ],
} as const

/** Open the toolbar's menu once its island has mounted. */
const openOrdersMenu = async (page: Page): Promise<void> => {
  await page.goto('/orders')
  await waitForIslandReady(page, '[data-island="dropdown-menu"]')
  await page.getByRole('button', { name: 'More' }).click()
}

/**
 * Let the menu bar's check on its trigger losing focus run before the next key.
 * While its menu is open, the trigger re-reads where focus went one timer task
 * after it left, and closes the menu if focus is outside its panel; a sub-menu's
 * panel counts as outside. The browser runs a pending key before that timer, so
 * a key sent at once can open the sub-menu, move focus into it and have the menu
 * closed under it. A reader's next key comes long after the check; a test's must
 * wait for it. A zero-delay timer set now runs after the one already queued.
 */
const afterTriggerBlurCheck = (page: Page): Promise<void> =>
  page.evaluate(() => new Promise<void>((resolve) => setTimeout(resolve, 0)))

/** The Sign out row of the Account menu's Settings sub-menu, on a page. */
const signOutRow = (on: Page) =>
  on.locator('[data-slot="dropdown-menu-sub-content"]').getByRole('menuitem', {
    name: 'Sign out',
  })

test.describe('US-PAGES-NAVIGATION-002: Dropdown Menu Component', () => {
  const menuSchema = {
    name: 'test-app',
    pages: [
      {
        id: '1',
        name: 'toolbar',
        path: '/toolbar',
        components: [
          {
            type: 'dropdown-menu',
            triggerLabel: 'Actions',
            props: { id: 'menu-trigger' },
            menuItems: [
              { label: 'Edit', icon: 'pencil', shortcut: 'Ctrl+E' },
              { label: 'Duplicate', icon: 'copy' },
              { separator: true },
              { label: 'Delete', icon: 'trash', variant: 'destructive' },
            ],
          },
        ],
      },
    ],
  } as const

  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-PAGES-DROPDOWN-MENU-001: type: dropdown-menu renders a menu on trigger click',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with a dropdown menu trigger (wait for island to hydrate)
      await startServerWithSchema(menuSchema)
      await page.goto('/toolbar')
      await page
        .locator('[data-island="dropdown-menu"][data-island-ready]')
        .first()
        .waitFor({ state: 'attached' })

      // WHEN: user clicks the trigger button (id from props.id)
      await page.locator('#menu-trigger').click()

      // THEN: the menu items are visible with correct ARIA roles
      await expect(page.getByRole('menuitem', { name: 'Edit' })).toBeVisible()
      await expect(page.getByRole('menuitem', { name: 'Duplicate' })).toBeVisible()
      await expect(page.getByRole('menuitem', { name: 'Delete' })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-DROPDOWN-MENU-002: menu items display icons and keyboard shortcuts',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with a dropdown menu configured with icons and shortcuts
      await startServerWithSchema(menuSchema)
      await page.goto('/toolbar')

      // WHEN: clicking the menu trigger to open the dropdown
      await page.locator('#menu-trigger').click()

      // THEN: the "Edit" item shows its icon and shortcut
      const editItem = page.getByRole('menuitem', { name: 'Edit' })
      await expect(editItem).toBeVisible()
      // Icon (SVG) should be present
      await expect(editItem.locator('svg')).toBeVisible()
      // Keyboard shortcut text should be displayed
      await expect(editItem).toContainText('Ctrl+E')
    }
  )

  test(
    'APP-PAGES-DROPDOWN-MENU-003: separator renders a visual divider between menu item groups',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with a dropdown menu configured with separators
      await startServerWithSchema(menuSchema)
      await page.goto('/toolbar')

      // WHEN: clicking the menu trigger to open the dropdown
      await page.locator('#menu-trigger').click()

      // THEN: a separator (divider) element exists between "Duplicate" and "Delete"
      const menu = page.getByRole('menu')
      await expect(menu).toBeVisible()
      const separators = menu.locator('[role="separator"]')
      expect(await separators.count()).toBeGreaterThanOrEqual(1)
    }
  )

  test(
    'APP-PAGES-DROPDOWN-MENU-004: variant: destructive styles the menu item with danger color',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with a dropdown menu containing a destructive Delete item
      await startServerWithSchema(menuSchema)
      await page.goto('/toolbar')

      // WHEN: clicking the menu trigger to open the dropdown
      await page.locator('#menu-trigger').click()

      // THEN: the "Delete" item carries the destructive class set by the island.
      //  The prestyle var-fallback recipe renders the error palette as
      //  `text-[var(--sv-error-fg,oklch(...))]` (see computeMenuItemClasses in
      //  overlay-default-classes.ts), so accept either the var-token form
      //  (`sv-error-fg`) or a semantic destructive/danger class name.
      const deleteItem = page.getByRole('menuitem', { name: 'Delete' })
      await expect(deleteItem).toBeVisible()
      const className = (await deleteItem.getAttribute('class')) ?? ''
      expect(className).toMatch(/sv-error-fg|text-error-fg|destructive|danger/)
    }
  )

  test(
    'APP-PAGES-DROPDOWN-MENU-005: authored props.className styles the pre-hydration SSR trigger',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a dropdown-menu styled as a primary call-to-action trigger
      // WHEN: fetching the server-rendered HTML (pre-hydration markup)
      // THEN: the SSR trigger <button> itself carries the authored className
      await runDropdown005({ startServerWithSchema, page })
      // The workflow reads the SSR trigger out of raw HTML rather than the DOM,
      // so re-assert against that same source.
      const ssrHtml = await (await page.request.get('/')).text()
      expect(ssrHtml).toContain('data-island="dropdown-menu"')
    }
  )

  test(
    'APP-PAGES-DROPDOWN-MENU-006: a label-trigger dropdown shows a chevron (SSR + hydrated); a context-menu does not',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with a label-trigger dropdown-menu (Try Sovrium CTA) AND a
      // WHEN: the server-rendered HTML is fetched (pre-hydration markup)
      // THEN: the dropdown-menu SSR trigger button carries a chevron svg, so the
      await runDropdown006({ startServerWithSchema, page })
      // The workflow ends with the context-menu region still chevron-free.
      await expect(
        page.locator('[data-island="context-menu"] [data-slot="context-menu-trigger"] svg')
      ).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-DROPDOWN-MENU-007: popupVariant "inverted" renders a dark popup surface with inverted item classes',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a dropdown-menu styled as a near-black primary CTA whose popup is
      // WHEN: the menu opens
      // THEN: the popup surface is inverted — it uses the near-black primary tone
      await runDropdown007({ startServerWithSchema, page })
      // The workflow ends with the inverted popup open.
      await expect(page.getByRole('menuitem').first()).toBeVisible()
    }
  )

  test(
    'APP-PAGES-DROPDOWN-MENU-008: openOnHover opens the dropdown on pointer hover (click still opens/closes)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a label-trigger dropdown-menu configured openOnHover:true
      // WHEN: the page hydrates
      // THEN: the popup opens on hover alone
      await runDropdown008({ startServerWithSchema, page })
      // The workflow ends with the menu re-opened by click.
      await expect(page.getByRole('menuitem', { name: 'Start free trial' })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-DROPDOWN-MENU-009: the label-trigger chevron inherits currentColor and rotates when open',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a label-trigger dropdown-menu (Get started CTA)
      // WHEN: the page hydrates
      // THEN: the chevron next to the label inherits the trigger's text color — it
      await runDropdown009({ startServerWithSchema, page })
      // The workflow ends with the trigger marked open, which drives the rotation.
      await expect(page.locator('#cta-trigger')).toHaveAttribute('data-popup-open', /.*/)
    }
  )

  test(
    'APP-PAGES-DROPDOWN-MENU-010: a page whose only interactive component is a dropdown-menu ships the island runtime and not the vanilla one',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // A menu needs the island entry bundle, and nothing of the vanilla runtime.
      //
      // The page asks for `/assets/client.js` only for the component types in
      // `INTERACTIVE_COMPONENT_TYPES` (`page-interactivity.ts`). `dropdown-menu` is not one of
      // them, on purpose: it is in `ISLAND_COMPONENT_TYPES`, so it gets the runtime it needs — the
      // island entry bundle, which is what mounts `menu-island`. What `/assets/client.js` carries
      // is toasts, filter/sort form submission, standalone fetch-button dispatch, native-select
      // publishers and session text: nothing a menu uses. Naming `dropdown-menu` there would ship a
      // second bundle to every page with a dropdown for no behaviour, and this criterion fails if
      // someone does.

      // GIVEN: a page whose only interactive component is a dropdown-menu,
      // beside a session-bound page as the anti-vacuity control
      // WHEN: each is served
      // THEN: the dropdown page ships the island entry and NOT
      // `/assets/client.js`, while the session-bound page ships the latter —
      // so the absence discriminates. See {@link runDropdown010}.
      await runDropdown010({ startServerWithSchema, page })

      // AND: the page the claim is about actually WORKS. Script gating is only
      // interesting for a page that renders a usable control, and without this
      // the criterion would be satisfied by a build that emitted the right
      // script tags around a broken trigger.
      await page.goto('/menu')
      await expect(page.getByRole('button', { name: 'Get started' })).toBeVisible()
    }
  )

  // ── @spec tests: the toggle item ─────────────
  //
  // The switch belongs on the right of its row, beside the label.

  test(
    'APP-PAGES-DROPDOWN-MENU-011: a menu item declaring `toggle` renders as a checkbox item announcing its state',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a dropdown whose second row declares `toggle: unchecked`
      // WHEN: the menu is opened
      // THEN: that row carries `role="menuitemcheckbox"` and
      // `aria-checked="false"`, while the ordinary row beside it stays a plain
      // `menuitem`. See {@link expectDropdown011}.
      await expectDropdown011({ startServerWithSchema, page })
    }
  )

  test(
    'APP-PAGES-DROPDOWN-MENU-012: the toggle switch sits to the RIGHT of its label, on the same row',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a toggle row carrying an icon, a label and a switch
      // WHEN: the menu is opened and the three boxes are measured
      // THEN: the switch begins at or after the label ends, and its vertical
      // centre falls inside the label's band — beside, not below. The icon is
      // read with the same two numbers as the control that proves left and
      // right are being told apart. See {@link expectDropdown012}.
      await expectDropdown012({ startServerWithSchema, page })
    }
  )

  test(
    'APP-PAGES-DROPDOWN-MENU-013: pressing a toggle flips its state, keeps the menu open, and writes nothing',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a dropdown with one toggle row, and every non-GET request recorded
      // WHEN: the row is pressed twice
      // THEN: `aria-checked` goes false -> true -> false, the popup stays
      // mounted throughout, and no request leaves the page — the state lives in
      // the reader's browser (DEC-150). See {@link expectDropdown013}.
      await expectDropdown013({ startServerWithSchema, page })
    }
  )

  test(
    'APP-PAGES-DROPDOWN-MENU-014: context-menu and menubar draw the same toggle row',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the other two component types that share `MenuItemSchema`
      // WHEN: each is opened in turn
      // THEN: each toggle row is a `menuitemcheckbox` starting in its authored
      // state with the switch right of the label, and each plain row beside it
      // is untouched. `context-menu` shares the menu panel with the dropdown
      // but opens on a right click; `menubar` has an island of its own, so
      // neither covers the other.
      // See {@link expectDropdown014}.
      await expectDropdown014({ startServerWithSchema, page })
    }
  )

  test(
    'APP-PAGES-DROPDOWN-MENU-030: a row with children opens a sub-menu of its rows, from the pointer and the keyboard, in a dropdown menu, a menu bar and a context menu',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: an orders page whose Orders menu, File menu bar and right-click
      // sheet each hold an Export row with two export formats under it
      await startServerWithSchema(exportSubMenuApp)
      await page.goto('/orders')
      await waitForIslandReady(page, '[data-island="dropdown-menu"]')

      // WHEN: the reader opens the Orders menu
      await page.getByRole('button', { name: 'Orders' }).click()
      const exportRow = page
        .locator('[data-slot="dropdown-menu-content"]')
        .getByRole('menuitem', { name: 'Export' })

      // THEN: Export announces a sub-menu, and its rows are not shown yet
      await expect(exportRow).toHaveAttribute('aria-haspopup', 'menu')
      await expect(exportRow.locator('svg')).toHaveCount(1)
      await expect(page.getByRole('menuitem', { name: 'As CSV' })).toHaveCount(0)

      // WHEN: the reader hovers Export
      await exportRow.hover()

      // THEN: the sub-menu opens with both formats
      await expect(page.getByRole('menuitem', { name: 'As CSV' })).toBeVisible()
      await expect(page.getByRole('menuitem', { name: 'As PDF' })).toBeVisible()

      // WHEN: the reader closes it with ArrowLeft, then opens it with ArrowRight
      await page.getByRole('menuitem', { name: 'As CSV' }).focus()
      await page.keyboard.press('ArrowLeft')

      // THEN: the sub-menu closes back onto Export
      await expect(page.getByRole('menuitem', { name: 'As CSV' })).toHaveCount(0)
      await expect(exportRow).toBeFocused()
      await page.keyboard.press('ArrowRight')
      await expect(page.getByRole('menuitem', { name: 'As CSV' })).toBeFocused()

      // WHEN: the reader chooses As CSV
      await page.keyboard.press('Enter')

      // THEN: its action runs
      await expect(page.locator('[data-toast]', { hasText: 'CSV export started' })).toBeVisible()

      // WHEN: the reader opens the menu bar's File menu and moves right on its Export row
      await page
        .locator('[role="menubar"] [data-slot="menubar-trigger"]', { hasText: 'File' })
        .click()
      const barExport = page
        .locator('[data-slot="menubar-content"]')
        .getByRole('menuitem', { name: 'Export' })
      await expect(barExport).toHaveAttribute('aria-haspopup', 'menu')
      await barExport.focus()
      await afterTriggerBlurCheck(page)
      await page.keyboard.press('ArrowRight')

      // THEN: its sub-menu opens, and its row runs its action (read in the menu
      // bar's own sub-menu: the Orders sub-menu may still be fading out)
      await page
        .locator('[data-slot="menubar-sub-content"]')
        .getByRole('menuitem', { name: 'As PDF' })
        .click()
      await expect(page.locator('[data-toast]', { hasText: 'PDF export started' })).toBeVisible()

      // WHEN: the reader right-clicks the sheet and hovers its Export row
      await page.keyboard.press('Escape')
      await page
        .locator('[data-island="context-menu"] [data-slot="context-menu-trigger"]')
        .click({ button: 'right' })
      const sheetExport = page
        .locator('[data-slot="context-menu-content"]')
        .getByRole('menuitem', { name: 'Export' })
      await expect(sheetExport).toHaveAttribute('aria-haspopup', 'menu')
      await sheetExport.hover()

      // THEN: the same sub-menu opens there too
      await expect(page.getByRole('menuitem', { name: 'As CSV' })).toBeVisible()

      // AND — THE CONTROL: a row without children stays a plain row
      await page.keyboard.press('Escape')
      await page.keyboard.press('Escape')
      await page.getByRole('button', { name: 'Orders' }).click()
      const refreshRow = page.getByRole('menuitem', { name: 'Refresh' })
      await expect(refreshRow).toBeVisible()
      await expect(refreshRow).not.toHaveAttribute('aria-haspopup', /.*/)
    }
  )

  test(
    'APP-PAGES-DROPDOWN-MENU-031: a row picked after the site was updated under the open page reloads the page once and tells the reader nothing was done, never running the row later',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the orders page, its Orders menu open on a Refresh row whose toast says the orders are up to date
      await startServerWithSchema(exportSubMenuApp)
      await page.goto('/orders')
      await waitForIslandReady(page, '[data-island="dropdown-menu"]')
      await page.getByRole('button', { name: 'Orders' }).click()
      await expect(page.getByRole('menuitem', { name: 'Refresh' })).toBeVisible()

      // WHEN: the site is updated while the page is open (every script the page
      // has not fetched yet is gone), and the reader picks Refresh
      await page.route(/\/assets\/.*\.js(\?|$)/, (route) =>
        route.fulfill({ status: 404, body: '' })
      )
      const reloaded = page.waitForEvent('load', { timeout: 10_000 })
      await page.getByRole('menuitem', { name: 'Refresh' }).click()

      // THEN: the page reloads to take the update
      await reloaded

      // THEN: the reloaded page tells the reader nothing was done and to choose again
      await expect(
        page.locator('[data-toast]', { hasText: /updated[\s\S]*choose again/i })
      ).toBeVisible()

      // THEN: the row was not run, then or later
      await expect(page.locator('[data-toast]', { hasText: 'Orders are up to date' })).toHaveCount(
        0
      )
    }
  )

  test(
    'APP-PAGES-DROPDOWN-MENU-032: a sub-menu draws every kind of row a menu draws — a heading, a toggle, a divider, a sign-out row — and startup refuses a sub-menu row that is not a menu row',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, createAuthenticatedUser, page }) => {
      // GIVEN: a signed-in bookseller whose Account menu holds a Settings row
      // with a Display heading, a Show archived toggle, a divider and Sign out
      await startServerWithSchema(accountSubMenuApp)
      await createAuthenticatedUser({
        email: 'mary.shelley@example.com',
        password: 'SecurePass123!',
        name: 'Mary Shelley',
      })
      await page.goto('/orders')
      await waitForIslandReady(page, '[data-island="dropdown-menu"]')

      // WHEN: she opens the menu and hovers Settings
      await page.getByRole('button', { name: 'Account' }).click()
      await page.getByRole('menuitem', { name: 'Settings' }).hover()
      const sub = page.locator('[data-slot="dropdown-menu-sub-content"]')

      // THEN: the sub-menu opens (the control) with its heading drawn as no item
      await expect(sub).toBeVisible()
      await expect(sub.getByText('Display', { exact: true })).toBeVisible()
      for (const role of ['menuitem', 'menuitemradio', 'menuitemcheckbox'] as const) {
        await expect(sub.getByRole(role, { name: 'Display' })).toHaveCount(0)
      }

      // THEN: Show archived is a toggle that starts off, and a divider is drawn
      const toggle = sub.getByRole('menuitemcheckbox', { name: 'Show archived' })
      await expect(toggle).toHaveAttribute('aria-checked', 'false')
      await expect(sub.getByRole('separator')).toHaveCount(1)

      // WHEN: she flips the toggle from the keyboard
      await toggle.focus()
      await page.keyboard.press('Space')

      // THEN: it is on
      await expect(toggle).toHaveAttribute('aria-checked', 'true')

      // WHEN: she picks Sign out
      await sub.getByRole('menuitem', { name: 'Sign out' }).click()

      // THEN: her session ends
      await expect
        .poll(
          async () => {
            const res = await page.request.get('/api/auth/get-session')
            const text = (await res.text()).trim()
            return text === '' || text === 'null' || text === '{}'
          },
          { timeout: 10_000, message: 'the sub-menu sign-out row left the session in place' }
        )
        .toBe(true)

      // WHEN: an author writes a sub-menu toggle as a yes/no instead of its state word
      const boot = startServerWithSchema(misspelledSubMenuToggleApp)

      // THEN: startup refuses it, naming the sub-menu row's key
      await expect(boot).rejects.toThrow(/children[\s\S]*toggle/)
    }
  )

  test(
    'APP-PAGES-DROPDOWN-MENU-033: a sign-out row that could not sign out never leaves as if it had, and says in the page language that the reader is still signed in, whether the server did not answer or the sign-out code could not load',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, createAuthenticatedUser, page }) => {
      // GIVEN: Mary signed in on the orders page, whose Account menu holds Settings > Sign out
      await startServerWithSchema(accountSubMenuApp)
      await createAuthenticatedUser({
        email: 'mary.shelley@example.com',
        password: 'SecurePass123!',
        name: 'Mary Shelley',
      })
      const stillSignedIn = async (): Promise<string> =>
        (await page.request.get('/api/auth/get-session')).text()

      // WHEN: the server does not answer her sign-out
      await page.goto('/orders')
      await waitForIslandReady(page, '[data-island="dropdown-menu"]')
      await page.getByRole('button', { name: 'Account' }).click()
      await page.getByRole('menuitem', { name: 'Settings' }).hover()
      await page.route('**/api/auth/sign-out', (route) => route.fulfill({ status: 503, body: '' }))
      await page
        .locator('[data-slot="dropdown-menu-sub-content"]')
        .getByRole('menuitem', { name: 'Sign out' })
        .click()

      // THEN: she is told she is still signed in, and the page stays where it was
      await expect(page.locator('[data-toast]', { hasText: /still signed in/i })).toBeVisible()
      await expect(page).toHaveURL('/orders')

      // THEN: her session is still there (the words are true)
      expect(await stillSignedIn()).toContain('mary.shelley@example.com')
      await page.unroute('**/api/auth/sign-out')

      // WHEN: in a fresh tab, the site is updated under the open page before her
      // sign-out's code has loaded (a first pick loads the menu's runner)
      const tab = await page.context().newPage()
      await tab.goto('/orders')
      await waitForIslandReady(tab, '[data-island="dropdown-menu"]')
      await tab.getByRole('button', { name: 'Account' }).click()
      await tab.getByRole('menuitem', { name: 'Refresh' }).click()
      await expect(tab.locator('[data-toast]', { hasText: 'Orders are up to date' })).toBeVisible()
      await tab.getByRole('button', { name: 'Account' }).click()
      await tab.getByRole('menuitem', { name: 'Settings' }).hover()
      const signOut = tab
        .locator('[data-slot="dropdown-menu-sub-content"]')
        .getByRole('menuitem', { name: 'Sign out' })
      await expect(signOut).toBeVisible()
      await tab.route(/\/assets\/.*\.js(\?|$)/, (route) => route.fulfill({ status: 404, body: '' }))
      const reloaded = tab.waitForEvent('load', { timeout: 10_000 })
      await signOut.click()

      // THEN: the page reloads to take the update and tells her she is still signed in
      await reloaded
      await expect(tab.locator('[data-toast]', { hasText: /still signed in/i })).toBeVisible()

      // THEN: her session is still there
      expect(await stillSignedIn()).toContain('mary.shelley@example.com')
      await tab.close()
    }
  )

  test(
    'APP-PAGES-DROPDOWN-MENU-034: a row picked after a second update in the same tab, once its reload is spent, tells the reader nothing was done and to reload the page',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the orders page in a tab that already reloaded once for an update
      await startServerWithSchema(exportSubMenuApp)
      const gone = /\/assets\/.*\.js(\?|$)/
      await page.goto('/orders')
      await waitForIslandReady(page, '[data-island="dropdown-menu"]')
      await page.getByRole('button', { name: 'Orders' }).click()
      await page.route(gone, (route) => route.fulfill({ status: 404, body: '' }))
      const reloaded = page.waitForEvent('load', { timeout: 10_000 })
      await page.getByRole('menuitem', { name: 'Refresh' }).click()
      await reloaded
      await expect(
        page.locator('[data-toast]', { hasText: /updated[\s\S]*choose again/i })
      ).toBeVisible()
      await page.unroute(gone)

      // WHEN: the reader opens the page again in that tab, and the site is updated a second time before a pick
      await page.goto('/orders')
      await waitForIslandReady(page, '[data-island="dropdown-menu"]')
      await page.getByRole('button', { name: 'Orders' }).click()
      await expect(page.getByRole('menuitem', { name: 'Refresh' })).toBeVisible()
      await page.route(gone, (route) => route.fulfill({ status: 404, body: '' }))
      await page.getByRole('menuitem', { name: 'Refresh' }).click()

      // THEN: the page tells her nothing was done and to reload it
      await expect(page.getByText(/nothing was done[\s\S]*reload the page/i).first()).toBeVisible()

      // THEN: the row did not run
      await expect(page.locator('[data-toast]', { hasText: 'Orders are up to date' })).toHaveCount(
        0
      )
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-PAGES-DROPDOWN-MENU-REGRESSION: dropdown menu renders with items, icons, and separator',
    { tag: ['@regression', '@domain:pages'] },
    async ({
      startServerWithSchema,
      page,
      signIn,
      signUp,
      executeQuery,
      createAuthenticatedUser,
    }) => {
      await startServerWithSchema(menuSchema)
      await page.goto('/toolbar')

      await test.step('APP-PAGES-DROPDOWN-MENU-001: trigger opens menu', async () => {
        await page.locator('#menu-trigger').click()
        await expect(page.getByRole('menuitem', { name: 'Edit' })).toBeVisible()
        await expect(page.getByRole('menuitem', { name: 'Delete' })).toBeVisible()
      })

      await test.step('APP-PAGES-DROPDOWN-MENU-002: icons and shortcuts displayed', async () => {
        await expect(page.getByRole('menuitem', { name: 'Edit' }).locator('svg')).toBeVisible()
        await expect(page.getByRole('menuitem', { name: 'Edit' })).toContainText('Ctrl+E')
      })

      await test.step('APP-PAGES-DROPDOWN-MENU-003: separator divides groups', async () => {
        const menu = page.getByRole('menu')
        expect(await menu.locator('[role="separator"]').count()).toBeGreaterThanOrEqual(1)
      })

      await test.step('APP-PAGES-DROPDOWN-MENU-004: destructive variant styles delete item', async () => {
        const deleteItem = page.getByRole('menuitem', { name: 'Delete' })
        const className = (await deleteItem.getAttribute('class')) ?? ''
        // Prestyle var-fallback recipe renders error palette as
        // `text-[var(--sv-error-fg,oklch(...))]` (see overlay-default-classes.ts).
        expect(className).toMatch(/sv-error-fg|text-error-fg|destructive|danger/)
      })

      await test.step('APP-PAGES-DROPDOWN-MENU-005: an authored className styles the trigger before hydration, so a styled CTA never flashes unstyled', async () => {
        await runDropdown005({ startServerWithSchema, page })
      })

      await test.step('APP-PAGES-DROPDOWN-MENU-006: a label-trigger dropdown shows a chevron in SSR and after hydration; a context-menu shows none', async () => {
        await runDropdown006({ startServerWithSchema, page })
      })

      await test.step('APP-PAGES-DROPDOWN-MENU-007: popupVariant "inverted" renders a dark popup surface with inverted item classes', async () => {
        await runDropdown007({ startServerWithSchema, page })
      })

      await test.step('APP-PAGES-DROPDOWN-MENU-008: openOnHover opens the dropdown on pointer hover, and click still opens and closes it', async () => {
        await runDropdown008({ startServerWithSchema, page })
      })

      await test.step('APP-PAGES-DROPDOWN-MENU-009: the label-trigger chevron inherits currentColor and rotates while the menu is open', async () => {
        await runDropdown009({ startServerWithSchema, page })
      })

      await test.step('APP-PAGES-DROPDOWN-MENU-010: a dropdown-only page ships the island runtime and not the vanilla one', async () => {
        await runDropdown010({ startServerWithSchema, page })
      })

      {
        await test.step('APP-PAGES-DROPDOWN-MENU-REGRESSION-2: an author adds a toggle to a menu and it reads and behaves as one on every menu surface — APP-PAGES-DROPDOWN-MENU-011: a `toggle` item is a checkbox item announcing its state', async () => {
          await expectDropdown011({
            startServerWithSchema: freshOnFirstBoot(startServerWithSchema),
            page,
          })
        })

        await test.step('APP-PAGES-DROPDOWN-MENU-012: its switch sits to the right of its label, on the same row', async () => {
          await expectDropdown012({ startServerWithSchema, page })
        })

        await test.step('APP-PAGES-DROPDOWN-MENU-013: pressing it flips the state, keeps the menu open and writes nothing', async () => {
          await expectDropdown013({ startServerWithSchema, page })
        })

        await test.step('APP-PAGES-DROPDOWN-MENU-014: context-menu and menubar draw the same toggle row', async () => {
          await expectDropdown014({ startServerWithSchema, page })
        })
      }

      {
        await test.step('APP-PAGES-DROPDOWN-MENU-REGRESSION-3: a dropdown in an action row looks like the buttons beside it once mounted — APP-PAGES-DROPDOWN-MENU-015: the mounted trigger is as tall as the default buttons beside it', async () => {
          await expectDropdown015({
            startServerWithSchema: freshOnFirstBoot(startServerWithSchema),
            page,
          })
        })
      }

      {
        await test.step('APP-PAGES-DROPDOWN-MENU-REGRESSION-4: a bookseller runs each of a toolbar menu’s actions — APP-PAGES-DROPDOWN-MENU-016: a toast item shows its toast', async () => {
          await startServerWithSchema(orderToolbarApp, { freshDatabase: true })
          await openOrdersMenu(page)
          await page.getByRole('menuitem', { name: 'Copy the shop link' }).click()
          await expect(page.locator('[data-toast]', { hasText: 'Shop link copied' })).toBeVisible()
        })

        await test.step('APP-PAGES-DROPDOWN-MENU-017: an automation item runs its automation', async () => {
          await page.getByRole('button', { name: 'More' }).click()
          await page.getByRole('menuitem', { name: 'Export orders' }).click()
          await expect
            .poll(async () => {
              const res = await page.request.get('/api/tables/audit_log/records')
              if (!res.ok()) return undefined
              const body = (await res.json()) as {
                records?: ReadonlyArray<{ fields?: { note?: string } }>
              }
              return body.records?.map((record) => record.fields?.note)
            })
            .toEqual(['orders exported from the menu'])
        })

        await test.step('APP-PAGES-DROPDOWN-MENU-018: a fetch item sends its request and shows its onSuccess toast', async () => {
          await page.getByRole('button', { name: 'More' }).click()
          await page.getByRole('menuitem', { name: 'Check for new orders' }).click()
          await expect(
            page.locator('[data-toast]', { hasText: 'Orders are up to date' })
          ).toBeVisible()
        })
      }

      await test.step('APP-PAGES-DROPDOWN-MENU-OUTCOME-REGRESSION + APP-PAGES-DROPDOWN-MENU-019: the export item moves on once started', async () => {
        await startServerWithSchema(exportMenuApp, { freshDatabase: true })
        await openOrdersMenu(page)
        await page.getByRole('menuitem', { name: 'Export orders' }).click()
        await expect(page.locator('[data-toast]', { hasText: 'Export started' })).toBeVisible()
        await expect(page).toHaveURL('/orders/exports')
      })

      await test.step('APP-PAGES-DROPDOWN-MENU-021: the exports page shows the toast the menu item raised', async () => {
        await expect(page.getByRole('heading', { name: 'Order exports' })).toBeVisible()
        await expect(page.locator('[data-toast]', { hasText: 'Export started' })).toBeVisible()
      })

      await test.step('APP-PAGES-DROPDOWN-MENU-CLOSE-REGRESSION + APP-PAGES-DROPDOWN-MENU-020: an item without close leaves the panel open, an item with it closes the panel', async () => {
        await startServerWithSchema(orderPanelMenuApp, { freshDatabase: true })
        const panel = await openOrderActions(page)
        await page.getByRole('menuitem', { name: 'Notify the customer' }).click()
        await expect(page.locator('[data-toast]', { hasText: 'Customer notified' })).toBeVisible()
        await expect(panel).toBeVisible()
        await panel.getByRole('button', { name: 'Order actions' }).click()
        await page.getByRole('menuitem', { name: 'Reprint the label' }).click()
        await expect(
          page.locator('[data-toast]', { hasText: 'Label sent to the printer' })
        ).toBeVisible()
        await expect(panel).toBeHidden()
      })

      {
        // ── Story: APP-PAGES-DROPDOWN-MENU-RADIO-REGRESSION (-022, -023, -024)
        await test.step('APP-PAGES-DROPDOWN-MENU-RADIO-REGRESSION: an order clerk switches the row density from the View menu under its heading', async () => {
          await startServerWithSchema(viewMenuApp, { freshDatabase: true })
          await openViewMenu(page)
        })

        await test.step('APP-PAGES-DROPDOWN-MENU-023: the heading is no item', async () => {
          await expect(
            page.getByRole('menu').getByText('Row density', { exact: true })
          ).toBeVisible()
          await expect(page.getByRole('menuitem', { name: 'Row density' })).toHaveCount(0)
          await page.keyboard.press('ArrowDown')
          await expect(densityRow(page, 'Compact')).toBeFocused()
        })

        await test.step('APP-PAGES-DROPDOWN-MENU-022: choosing a density moves the check', async () => {
          await expect(densityRow(page, 'Comfortable')).toHaveAttribute('aria-checked', 'true')
          await densityRow(page, 'Spacious').click()
          await expect(page.getByRole('menu')).toBeVisible()
          await expect(densityRow(page, 'Spacious')).toHaveAttribute('aria-checked', 'true')
          await expect(densityRow(page, 'Comfortable')).toHaveAttribute('aria-checked', 'false')
        })

        await test.step('APP-PAGES-DROPDOWN-MENU-024: a context menu draws the same rows', async () => {
          await startServerWithSchema({
            name: 'test-app',
            pages: [
              {
                id: '1',
                name: 'surfaces',
                path: '/surfaces',
                meta: { lang: 'en-US', title: 'Surfaces', description: 'A context menu' },
                components: [
                  {
                    type: 'context-menu',
                    props: { id: 'ctx' },
                    children: [{ type: 'text', content: 'Right-click the sheet for view options' }],
                    menuItems: VIEW_MENU_ITEMS,
                  },
                ],
              },
            ],
          })
          await page.goto('/surfaces')
          await page.locator('[data-island="context-menu"][data-island-ready]').first().waitFor({
            state: 'attached',
          })
          await page
            .locator('[data-island="context-menu"] [data-slot="context-menu-trigger"]')
            .first()
            .click({ button: 'right' })
          await expect(densityRow(page, 'Comfortable')).toHaveAttribute('aria-checked', 'true')
          await expect(
            page.getByRole('menu').getByText('Row density', { exact: true })
          ).toBeVisible()
        })
      }

      await test.step("APP-PAGES-DROPDOWN-MENU-025: the arrow keys move between a menubar's menus, closed and open", async () => {
        await expectDropdown025({ startServerWithSchema, page })
      })

      await test.step('APP-PAGES-DROPDOWN-MENU-026: theme rows are one radio group that switches and remembers the page theme', async () => {
        await page.emulateMedia({ colorScheme: 'light' })
        await startServerWithSchema(accountThemeMenuApp, { freshDatabase: true })
        await page.goto('/orders')
        const html = page.locator('html')
        await openAccountMenu(page)
        await expect(themeRow(page, 'System')).toHaveAttribute('aria-checked', 'true')
        await themeRow(page, 'Dark').click()
        await expect(html).toHaveClass(/(^|\s)dark(\s|$)/)
        expect(await page.evaluate(() => window.localStorage.getItem('theme'))).toBe('dark')
        await page.reload()
        await openAccountMenu(page)
        await expect(themeRow(page, 'Dark')).toHaveAttribute('aria-checked', 'true')
        await page.emulateMedia({ colorScheme: 'dark' })
        await themeRow(page, 'System').click()
        expect(await page.evaluate(() => window.localStorage.getItem('theme'))).toBeNull()
        await expect(html).toHaveClass(/(^|\s)dark(\s|$)/)
      })

      await test.step('APP-PAGES-DROPDOWN-MENU-028: a download item in « More » saves the file under its name', async () => {
        await page.emulateMedia({ colorScheme: 'light' })
        await startServerWithSchema(pipelineMoreApp, {
          freshDatabase: true,
          adminBootstrap: DEALS_ADMIN,
        })
        await signIn({ email: DEALS_ADMIN.email, password: DEALS_ADMIN.password })
        await executeQuery(DEAL_SEED)
        await openPipelineMore(page)
        const download = page.waitForEvent('download')
        await page.getByRole('menuitem', { name: 'Download a copy' }).click()
        expect((await download).suggestedFilename()).toBe('deals.csv')
      })

      await test.step('APP-PAGES-DROPDOWN-MENU-027: an import item in « More » opens the import and writes its rows', async () => {
        await page.keyboard.press('Escape')
        await openPipelineMore(page)
        await page.getByRole('menuitem', { name: 'Import a file' }).click()
        const dialog = page.getByRole('dialog')
        await expect(dialog).toBeVisible()
        const chooser = page.waitForEvent('filechooser')
        await dialog.getByText(/upload.*csv|browse/i).click()
        await (
          await chooser
        ).setFiles({
          name: 'deals.csv',
          mimeType: 'text/csv',
          buffer: Buffer.from('title,owner\nHooli merger,Ines'),
        })
        await dialog.getByRole('button', { name: /next|continue/i }).click()
        await dialog.getByRole('button', { name: /^import without/i }).click()
        await expect(page.getByText(/1.*record.*imported|imported.*1/i)).toBeVisible()
        const written = await executeQuery(
          "SELECT count(*) AS n FROM deals WHERE title = 'Hooli merger'"
        )
        expect(Number(written.rows[0].n)).toBe(1)
      })

      await test.step('APP-PAGES-DROPDOWN-MENU-029: the import item is withheld from a reader who may not create', async () => {
        await signUp(DEALS_MEMBER)
        await signIn({ email: DEALS_MEMBER.email, password: DEALS_MEMBER.password })
        await openPipelineMore(page)
        await expect(page.getByRole('menuitem', { name: 'Download a copy' })).toBeVisible()
        await expect(page.getByRole('menuitem', { name: 'Import a file' })).toHaveCount(0)
      })

      await test.step('APP-PAGES-DROPDOWN-MENU-030: a row with children opens a sub-menu in a dropdown, a menu bar and a context menu', async () => {
        await startServerWithSchema(exportSubMenuApp, { freshDatabase: true })
        await page.goto('/orders')
        await waitForIslandReady(page, '[data-island="dropdown-menu"]')
        await page.getByRole('button', { name: 'Orders' }).click()
        const exportRow = page
          .locator('[data-slot="dropdown-menu-content"]')
          .getByRole('menuitem', { name: 'Export' })
        await expect(exportRow).toHaveAttribute('aria-haspopup', 'menu')
        await expect(exportRow.locator('svg')).toHaveCount(1)
        await exportRow.hover()
        await expect(page.getByRole('menuitem', { name: 'As PDF' })).toBeVisible()
        await page.getByRole('menuitem', { name: 'As CSV' }).focus()
        await page.keyboard.press('ArrowLeft')
        await expect(page.getByRole('menuitem', { name: 'As CSV' })).toHaveCount(0)
        await expect(exportRow).toBeFocused()
        await page.keyboard.press('ArrowRight')
        await expect(page.getByRole('menuitem', { name: 'As CSV' })).toBeFocused()
        await page.keyboard.press('Enter')
        await expect(page.locator('[data-toast]', { hasText: 'CSV export started' })).toBeVisible()
        await page
          .locator('[role="menubar"] [data-slot="menubar-trigger"]', { hasText: 'File' })
          .click()
        const barExport = page
          .locator('[data-slot="menubar-content"]')
          .getByRole('menuitem', { name: 'Export' })
        await expect(barExport).toHaveAttribute('aria-haspopup', 'menu')
        await barExport.focus()
        await afterTriggerBlurCheck(page)
        await page.keyboard.press('ArrowRight')
        await page
          .locator('[data-slot="menubar-sub-content"]')
          .getByRole('menuitem', { name: 'As PDF' })
          .click()
        await expect(page.locator('[data-toast]', { hasText: 'PDF export started' })).toBeVisible()
        await page.keyboard.press('Escape')
        await page
          .locator('[data-island="context-menu"] [data-slot="context-menu-trigger"]')
          .click({ button: 'right' })
        const sheetExport = page
          .locator('[data-slot="context-menu-content"]')
          .getByRole('menuitem', { name: 'Export' })
        await expect(sheetExport).toHaveAttribute('aria-haspopup', 'menu')
        await sheetExport.hover()
        await expect(page.getByRole('menuitem', { name: 'As CSV' })).toBeVisible()
        await page.keyboard.press('Escape')
        await page.keyboard.press('Escape')
        await page.getByRole('button', { name: 'Orders' }).click()
        const refreshRow = page.getByRole('menuitem', { name: 'Refresh' })
        await expect(refreshRow).toBeVisible()
        await expect(refreshRow).not.toHaveAttribute('aria-haspopup', /.*/)
      })

      await test.step('APP-PAGES-DROPDOWN-MENU-031: a row picked after the site was updated reloads once, says nothing was done, and never runs', async () => {
        // A tab of its own: a tab spends ONE recovery reload, and an earlier
        // step's server switch may already have spent this page's.
        const tab = await page.context().newPage()
        await tab.goto('/orders')
        await waitForIslandReady(tab, '[data-island="dropdown-menu"]')
        await tab.getByRole('button', { name: 'Orders' }).click()
        await expect(tab.getByRole('menuitem', { name: 'Refresh' })).toBeVisible()
        await tab.route(/\/assets\/.*\.js(\?|$)/, (route) =>
          route.fulfill({ status: 404, body: '' })
        )
        const reloaded = tab.waitForEvent('load', { timeout: 10_000 })
        await tab.getByRole('menuitem', { name: 'Refresh' }).click()
        await reloaded
        await expect(
          tab.locator('[data-toast]', { hasText: /updated[\s\S]*choose again/i })
        ).toBeVisible()
        await expect(tab.locator('[data-toast]', { hasText: 'Orders are up to date' })).toHaveCount(
          0
        )
        await tab.close()
      })

      await test.step('APP-PAGES-DROPDOWN-MENU-034: once a tab spent its reload, a row picked after a second update says nothing was done and to reload the page', async () => {
        const tab = await page.context().newPage()
        const gone = /\/assets\/.*\.js(\?|$)/
        await tab.goto('/orders')
        await waitForIslandReady(tab, '[data-island="dropdown-menu"]')
        await tab.getByRole('button', { name: 'Orders' }).click()
        await tab.route(gone, (route) => route.fulfill({ status: 404, body: '' }))
        const reloaded = tab.waitForEvent('load', { timeout: 10_000 })
        await tab.getByRole('menuitem', { name: 'Refresh' }).click()
        await reloaded
        await expect(
          tab.locator('[data-toast]', { hasText: /updated[\s\S]*choose again/i })
        ).toBeVisible()
        await tab.unroute(gone)
        await tab.goto('/orders')
        await waitForIslandReady(tab, '[data-island="dropdown-menu"]')
        await tab.getByRole('button', { name: 'Orders' }).click()
        await expect(tab.getByRole('menuitem', { name: 'Refresh' })).toBeVisible()
        await tab.route(gone, (route) => route.fulfill({ status: 404, body: '' }))
        await tab.getByRole('menuitem', { name: 'Refresh' }).click()
        await expect(tab.getByText(/nothing was done[\s\S]*reload the page/i).first()).toBeVisible()
        await expect(tab.locator('[data-toast]', { hasText: 'Orders are up to date' })).toHaveCount(
          0
        )
        await tab.close()
      })

      await test.step('APP-PAGES-DROPDOWN-MENU-032: a sub-menu draws a heading, a toggle, a divider and a sign-out row, and startup refuses a misspelled sub-menu toggle', async () => {
        await startServerWithSchema(accountSubMenuApp, { freshDatabase: true })
        await createAuthenticatedUser({
          email: 'mary.shelley@example.com',
          password: 'SecurePass123!',
          name: 'Mary Shelley',
        })
        await page.goto('/orders')
        await waitForIslandReady(page, '[data-island="dropdown-menu"]')
        await page.getByRole('button', { name: 'Account' }).click()
        await page.getByRole('menuitem', { name: 'Settings' }).hover()
        const sub = page.locator('[data-slot="dropdown-menu-sub-content"]')
        await expect(sub).toBeVisible()
        await expect(sub.getByText('Display', { exact: true })).toBeVisible()
        for (const role of ['menuitem', 'menuitemradio', 'menuitemcheckbox'] as const) {
          await expect(sub.getByRole(role, { name: 'Display' })).toHaveCount(0)
        }
        const toggle = sub.getByRole('menuitemcheckbox', { name: 'Show archived' })
        await expect(toggle).toHaveAttribute('aria-checked', 'false')
        await expect(sub.getByRole('separator')).toHaveCount(1)
        await toggle.focus()
        await page.keyboard.press('Space')
        await expect(toggle).toHaveAttribute('aria-checked', 'true')
        await sub.getByRole('menuitem', { name: 'Sign out' }).click()
        await expect
          .poll(
            async () => {
              const res = await page.request.get('/api/auth/get-session')
              const text = (await res.text()).trim()
              return text === '' || text === 'null' || text === '{}'
            },
            { timeout: 10_000, message: 'the sub-menu sign-out row left the session in place' }
          )
          .toBe(true)
        await expect(startServerWithSchema(misspelledSubMenuToggleApp)).rejects.toThrow(
          /children[\s\S]*toggle/
        )
      })

      await test.step('APP-PAGES-DROPDOWN-MENU-033: a sign-out that could not sign out stays and says she is still signed in, whether the server did not answer or its code could not load', async () => {
        await startServerWithSchema(accountSubMenuApp, { freshDatabase: true })
        await createAuthenticatedUser({
          email: 'mary.shelley@example.com',
          password: 'SecurePass123!',
          name: 'Mary Shelley',
        })
        const stillSignedIn = async (): Promise<string> =>
          (await page.request.get('/api/auth/get-session')).text()
        await page.goto('/orders')
        await waitForIslandReady(page, '[data-island="dropdown-menu"]')
        await page.getByRole('button', { name: 'Account' }).click()
        await page.getByRole('menuitem', { name: 'Settings' }).hover()
        await page.route('**/api/auth/sign-out', (route) =>
          route.fulfill({ status: 503, body: '' })
        )
        await signOutRow(page).click()
        await expect(page.locator('[data-toast]', { hasText: /still signed in/i })).toBeVisible()
        await expect(page).toHaveURL('/orders')
        expect(await stillSignedIn()).toContain('mary.shelley@example.com')
        await page.unroute('**/api/auth/sign-out')
        const tab = await page.context().newPage()
        await tab.goto('/orders')
        await waitForIslandReady(tab, '[data-island="dropdown-menu"]')
        await tab.getByRole('button', { name: 'Account' }).click()
        await tab.getByRole('menuitem', { name: 'Refresh' }).click()
        await expect(
          tab.locator('[data-toast]', { hasText: 'Orders are up to date' })
        ).toBeVisible()
        await tab.getByRole('button', { name: 'Account' }).click()
        await tab.getByRole('menuitem', { name: 'Settings' }).hover()
        await expect(signOutRow(tab)).toBeVisible()
        await tab.route(/\/assets\/.*\.js(\?|$)/, (route) =>
          route.fulfill({ status: 404, body: '' })
        )
        const reloaded = tab.waitForEvent('load', { timeout: 10_000 })
        await signOutRow(tab).click()
        await reloaded
        await expect(tab.locator('[data-toast]', { hasText: /still signed in/i })).toBeVisible()
        expect(await stillSignedIn()).toContain('mary.shelley@example.com')
        await tab.close()
      })
    }
  )

  test(
    'APP-PAGES-DROPDOWN-MENU-015: the mounted trigger is as tall as the default buttons beside it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page heading's action row, a default button beside a dropdown
      // whose trigger is authored with a class
      // WHEN: the dropdown island has mounted
      // THEN: the trigger is as tall as the button (and keeps its class).
      // See {@link expectDropdown015}.
      await expectDropdown015({ startServerWithSchema, page })
    }
  )

  // ── A menu item runs the action it declares ─────────────────
  //
  // `MenuItemSchema.action` is the full `ActionSchema`, and a menu item runs whichever it declares.
  // Each spec below asserts the action's OUTCOME — a toast on screen, a row the automation wrote, a
  // request on the wire — because an item that merely closes the menu passes any weaker test.

  test(
    'APP-PAGES-DROPDOWN-MENU-016: a menu item whose action is a toast shows that toast',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the order toolbar's menu, with a "Copy the shop link" toast item
      await startServerWithSchema(orderToolbarApp)
      await openOrdersMenu(page)

      // WHEN: the reader picks the item
      await page.getByRole('menuitem', { name: 'Copy the shop link' }).click()

      // THEN: its toast is on screen
      await expect(page.locator('[data-toast]', { hasText: 'Shop link copied' })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-DROPDOWN-MENU-017: a menu item whose action is an automation runs it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the order toolbar's menu, with an "Export orders" automation item
      // whose automation writes one audit row
      await startServerWithSchema(orderToolbarApp)
      await openOrdersMenu(page)

      // WHEN: the reader picks the item
      const pressed = page.waitForRequest(
        (request) =>
          request.method() === 'POST' &&
          request.url().endsWith('/api/automations/export-orders/form-action')
      )
      await page.getByRole('menuitem', { name: 'Export orders' }).click()
      await pressed

      // THEN: the automation ran — its row is in the audit log
      await expect
        .poll(
          async () => {
            const res = await page.request.get('/api/tables/audit_log/records')
            if (!res.ok()) return undefined
            const body = (await res.json()) as {
              records?: ReadonlyArray<{ fields?: { note?: string } }>
            }
            return body.records?.map((record) => record.fields?.note)
          },
          { timeout: 10_000, message: 'the menu item never ran its automation' }
        )
        .toEqual(['orders exported from the menu'])
    }
  )

  test(
    'APP-PAGES-DROPDOWN-MENU-018: a menu item whose action is a fetch sends its request and shows its onSuccess toast',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the order toolbar's menu, with a "Check for new orders" fetch item
      await startServerWithSchema(orderToolbarApp)
      await openOrdersMenu(page)

      // WHEN: the reader picks the item
      const checked = page.waitForResponse(
        (response) =>
          response.request().method() === 'GET' &&
          new URL(response.url()).pathname === '/api/tables/orders/records'
      )
      await page.getByRole('menuitem', { name: 'Check for new orders' }).click()

      // THEN: the request left the page and was answered
      expect((await checked).ok()).toBe(true)

      // AND: the item's onSuccess toast is on screen
      await expect(page.locator('[data-toast]', { hasText: 'Orders are up to date' })).toBeVisible()
    }
  )
})

// ── A menu item's automation moves on once its start is accepted ────────────
//
// A menu item that starts an automation shows its toast, then takes the reader to the address, once
// the start is accepted.

/** The order toolbar, whose "Export orders" item opens the exports page once started. */
const exportMenuApp = {
  name: 'corner-bookshop',
  tables: [
    {
      name: 'audit_log',
      permissions: { read: 'all' as const },
      fields: [{ name: 'note', type: 'single-line-text' as const }],
    },
  ],
  automations: [
    {
      name: 'export-orders',
      trigger: { type: 'manual' as const },
      actions: [
        {
          name: 'noteExport',
          type: 'record' as const,
          operator: 'create' as const,
          props: { table: 'audit_log', data: { note: 'orders exported from the menu' } },
        },
      ],
    },
  ],
  pages: [
    {
      name: 'orders',
      path: '/orders',
      meta: { lang: 'en-GB', title: 'Orders', description: 'Open orders' },
      components: [
        {
          type: 'dropdown-menu',
          triggerLabel: 'More',
          props: { id: 'orders-more' },
          menuItems: [
            {
              label: 'Export orders',
              action: {
                type: 'automation',
                name: 'export-orders',
                onSuccess: {
                  toast: { message: 'Export started', variant: 'success' },
                  navigate: '/orders/exports',
                },
              },
            },
          ],
        },
      ],
    },
    {
      name: 'exports',
      path: '/orders/exports',
      meta: { lang: 'en-GB', title: 'Exports', description: 'Order exports' },
      components: [{ type: 'text', element: 'h1', content: 'Order exports' }],
    },
  ],
}

test.describe('US-PAGES-NAVIGATION-002: a menu item that moves on', () => {
  test(
    'APP-PAGES-DROPDOWN-MENU-019: a menu item whose automation onSuccess names navigate shows its toast and takes the reader there once the start is accepted',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the order toolbar, its menu open
      await startServerWithSchema(exportMenuApp)
      await openOrdersMenu(page)

      // WHEN: the bookseller picks Export orders
      const started = page.waitForResponse(
        (response) =>
          response.request().method() === 'POST' &&
          response.url().endsWith('/api/automations/export-orders/form-action')
      )
      await page.getByRole('menuitem', { name: 'Export orders' }).click()
      expect((await started).ok()).toBe(true)

      // THEN: the start is confirmed, then the bookseller lands on the exports page
      await expect(page.locator('[data-toast]', { hasText: 'Export started' })).toBeVisible()
      await expect(page).toHaveURL('/orders/exports')
      await expect(page.getByRole('heading', { name: 'Order exports' })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-DROPDOWN-MENU-021: a menu item whose toast sits beside a navigate shows the toast on the page it lands on',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the order toolbar, its menu open
      await startServerWithSchema(exportMenuApp)
      await openOrdersMenu(page)

      // WHEN: the bookseller picks Export orders
      await page.getByRole('menuitem', { name: 'Export orders' }).click()

      // THEN: the exports page — which raises no toast of its own — shows the
      // confirmation as it loads
      await expect(page).toHaveURL('/orders/exports')
      await expect(page.getByRole('heading', { name: 'Order exports' })).toBeVisible()
      await expect(page.locator('[data-toast]', { hasText: 'Export started' })).toBeVisible()
    }
  )
})

// ── A menu item closes the overlay its menu sits in (APP-PAGES-DROPDOWN-MENU-020)
//
// A menu's popup closes as soon as an item is chosen. Once the item's automation start is accepted,
// `onSuccess.close: true` also closes the drawer or dialog holding the menu, after the toast. An
// item that does not ask leaves it open.

/** The bookshop's order side panel, whose "Order actions" menu reprints the label or notifies the customer. */
const orderPanelMenuApp = {
  name: 'corner-bookshop-panel',
  tables: [
    {
      name: 'audit_log',
      permissions: { read: 'all' as const },
      fields: [{ name: 'note', type: 'single-line-text' as const }],
    },
  ],
  automations: [
    {
      name: 'reprint-label',
      trigger: { type: 'manual' as const },
      actions: [
        {
          name: 'noteReprint',
          type: 'record' as const,
          operator: 'create' as const,
          props: { table: 'audit_log', data: { note: 'ORD-2041 label reprinted' } },
        },
      ],
    },
    {
      name: 'notify-customer',
      trigger: { type: 'manual' as const },
      actions: [
        {
          name: 'noteNotice',
          type: 'record' as const,
          operator: 'create' as const,
          props: { table: 'audit_log', data: { note: 'ORD-2041 customer notified' } },
        },
      ],
    },
  ],
  pages: [
    {
      name: 'order',
      path: '/orders/ord-2041',
      meta: { lang: 'en-GB', title: 'Order ORD-2041', description: 'One order' },
      components: [
        { type: 'text', element: 'h1', content: 'Order ORD-2041' },
        {
          type: 'button',
          props: {
            id: 'open-order-panel',
            label: 'Open the order panel',
            interactions: { click: { modal: 'order-panel' } },
          },
        },
        {
          type: 'sheet',
          props: { id: 'order-panel', title: 'Order ORD-2041' },
          drawerSide: 'right' as const,
          children: [
            { type: 'text', element: 'p', content: 'Three books, to ship to Lyon.' },
            {
              type: 'dropdown-menu',
              triggerLabel: 'Order actions',
              props: { id: 'order-actions' },
              menuItems: [
                {
                  label: 'Notify the customer',
                  action: {
                    type: 'automation',
                    name: 'notify-customer',
                    onSuccess: { toast: { message: 'Customer notified', variant: 'success' } },
                  },
                },
                {
                  label: 'Reprint the label',
                  action: {
                    type: 'automation',
                    name: 'reprint-label',
                    onSuccess: {
                      toast: { message: 'Label sent to the printer', variant: 'success' },
                      close: true,
                    },
                  },
                },
              ],
            },
          ],
        },
      ],
    },
  ],
}

/** Open the order side panel, then its Order actions menu, once both islands have mounted. */
const openOrderActions = async (page: Page) => {
  await page.goto('/orders/ord-2041')
  await waitForIslandReady(page, '[data-island="sheet"]')
  await page.locator('#open-order-panel').click()
  const panel = page.getByRole('dialog', { name: 'Order ORD-2041' })
  await expect(panel).toBeVisible()
  await waitForIslandReady(page, '[data-island="dropdown-menu"]')
  await panel.getByRole('button', { name: 'Order actions' }).click()
  await expect(page.getByRole('menu')).toBeVisible()
  return panel
}

/** Wait for the accepted start of `automation`, and return whether it was accepted. */
const acceptedStartOf = (page: Page, automation: string) =>
  page
    .waitForResponse(
      (response) =>
        response.request().method() === 'POST' &&
        new RegExp(`/api/automations/${automation}/form-action(\\?|$)`).test(response.url())
    )
    .then((response) => response.ok())

test.describe('US-PAGES-NAVIGATION-002: a menu item that closes the panel around its menu', () => {
  test(
    'APP-PAGES-DROPDOWN-MENU-020: a menu item whose automation onSuccess sets close closes the drawer holding the menu once the start is accepted, while an item without it leaves the drawer open',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the order side panel open, its Order actions menu open
      await startServerWithSchema(orderPanelMenuApp)
      const panel = await openOrderActions(page)

      // WHEN (control): the bookseller picks Notify the customer, which declares no close
      const notified = acceptedStartOf(page, 'notify-customer')
      await page.getByRole('menuitem', { name: 'Notify the customer' }).click()
      expect(await notified).toBe(true)

      // THEN: the notice is confirmed, the menu's popup has closed, and the panel stays open
      await expect(page.locator('[data-toast]', { hasText: 'Customer notified' })).toBeVisible()
      await expect(page.getByRole('menu')).toHaveCount(0)
      await expect(panel).toBeVisible()

      // WHEN: the bookseller opens the menu again and picks Reprint the label
      await panel.getByRole('button', { name: 'Order actions' }).click()
      const reprinted = acceptedStartOf(page, 'reprint-label')
      await page.getByRole('menuitem', { name: 'Reprint the label' }).click()
      expect(await reprinted).toBe(true)

      // THEN: the reprint is confirmed, and the panel holding the menu closes too
      await expect(
        page.locator('[data-toast]', { hasText: 'Label sent to the printer' })
      ).toBeVisible()
      await expect(panel).toBeHidden()
      await expect(page.getByRole('dialog')).toHaveCount(0)

      // AND: the bookseller is still on the order page — the close did not reload it
      await expect(page).toHaveURL('/orders/ord-2041')
      await expect(page.getByRole('heading', { name: 'Order ORD-2041' })).toBeVisible()
    }
  )
})

// ── Radio rows and group headings ─────
//
// `MenuItemSchema` takes `radioGroup` and `heading` (Reference: shadcn/ui Dropdown Menu, its radio
// group and label). The schema is shared by `dropdown-menu`, `context-menu` and `menubar`, and -024
// holds the two that render through their own paths.
//
// A radio row keeps the menu open when chosen, as a toggle row does (-013):
// Base UI's `Menu.RadioItem`, under shadcn's DropdownMenuRadioItem, defaults
// `closeOnClick` to false. The criteria read the new check in the open menu.

/** A "View" menu: a heading, three density rows of one radio group, a separator, a plain row. */
const VIEW_MENU_ITEMS = [
  { label: 'Row density', heading: true },
  { label: 'Compact', radioGroup: 'density' },
  { label: 'Comfortable', radioGroup: 'density', toggle: 'checked' },
  { label: 'Spacious', radioGroup: 'density' },
  { separator: true },
  { label: 'Export as CSV', icon: 'download' },
] as const

const viewMenuApp = {
  name: 'test-app',
  pages: [
    {
      id: '1',
      name: 'orders',
      path: '/orders',
      meta: { lang: 'en-US', title: 'Orders', description: 'Order list' },
      components: [
        {
          type: 'dropdown-menu',
          triggerLabel: 'View',
          props: { id: 'view-trigger' },
          menuItems: VIEW_MENU_ITEMS,
        },
      ],
    },
  ],
}

/** Open the "View" dropdown once its island has mounted. */
const openViewMenu = async (page: Page): Promise<void> => {
  await page.goto('/orders')
  await waitForIslandReady(page, '[data-island="dropdown-menu"]')
  await page.locator('#view-trigger').click()
  await expect(page.getByRole('menu')).toBeVisible()
}

/** The three density rows, as the radio items the menu must expose. */
const densityRow = (page: Page, name: string) => page.getByRole('menuitemradio', { name })

test.describe('US-PAGES-NAVIGATION-002: radio rows and group headings', () => {
  test(
    'APP-PAGES-DROPDOWN-MENU-022: rows sharing a radioGroup are radio items of one group, the one whose toggle is checked starts checked, and choosing another moves the check',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: An order list whose View menu offers three row densities
      await startServerWithSchema(viewMenuApp)
      await openViewMenu(page)

      // THEN: The three densities are radio items, Comfortable checked as authored
      await expect(densityRow(page, 'Compact')).toHaveAttribute('aria-checked', 'false')
      await expect(densityRow(page, 'Comfortable')).toHaveAttribute('aria-checked', 'true')
      await expect(densityRow(page, 'Spacious')).toHaveAttribute('aria-checked', 'false')

      // AND — THE CONTROL: the plain row stayed a plain menu item
      await expect(page.getByRole('menuitem', { name: 'Export as CSV' })).toBeVisible()

      // WHEN: The reader chooses Compact
      await densityRow(page, 'Compact').click()

      // THEN: The menu stays open, as it does for a toggle row …
      await expect(page.getByRole('menu')).toBeVisible()

      // … and Compact is now the one checked row of the group
      await expect(densityRow(page, 'Compact')).toHaveAttribute('aria-checked', 'true')
      await expect(densityRow(page, 'Comfortable')).toHaveAttribute('aria-checked', 'false')
      await expect(densityRow(page, 'Spacious')).toHaveAttribute('aria-checked', 'false')
    }
  )

  test(
    'APP-PAGES-DROPDOWN-MENU-023: a heading row renders as a group label that is not a menu item and that the keyboard passes over',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: The same View menu, which opens with a "Row density" heading
      await startServerWithSchema(viewMenuApp)
      await openViewMenu(page)
      const menu = page.getByRole('menu')

      // THEN: The heading is drawn …
      await expect(menu.getByText('Row density', { exact: true })).toBeVisible()

      // … but it is no item of any kind
      for (const role of ['menuitem', 'menuitemradio', 'menuitemcheckbox'] as const) {
        await expect(menu.getByRole(role, { name: 'Row density' })).toHaveCount(0)
      }

      // WHEN: The reader moves into the menu with the keyboard
      await page.keyboard.press('ArrowDown')

      // THEN: The first row reached is the first density, not the heading
      await expect(densityRow(page, 'Compact')).toBeFocused()
    }
  )

  test(
    'APP-PAGES-DROPDOWN-MENU-024: context-menu and menubar draw the same radio rows and headings',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: A context menu and a menubar carrying the same density rows
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'surfaces',
            path: '/surfaces',
            meta: { lang: 'en-US', title: 'Surfaces', description: 'Both menu surfaces' },
            components: [
              {
                type: 'context-menu',
                props: { id: 'ctx' },
                children: [{ type: 'text', content: 'Right-click the sheet for view options' }],
                menuItems: VIEW_MENU_ITEMS,
              },
              {
                type: 'menubar',
                props: { id: 'bar', menus: [{ label: 'View', items: VIEW_MENU_ITEMS }] },
              },
            ],
          },
        ],
      })
      await page.goto('/surfaces')

      // WHEN: The context menu is opened with a right click on its children
      await page.locator('[data-island="context-menu"][data-island-ready]').first().waitFor({
        state: 'attached',
      })
      await page
        .locator('[data-island="context-menu"] [data-slot="context-menu-trigger"]')
        .first()
        .click({ button: 'right' })

      // THEN: Its density rows are radio items and its heading is no item
      await expect(densityRow(page, 'Comfortable')).toHaveAttribute('aria-checked', 'true')
      await expect(page.getByRole('menuitem', { name: 'Row density' })).toHaveCount(0)
      await expect(page.getByRole('menu').getByText('Row density', { exact: true })).toBeVisible()

      // WHEN: The menubar's View menu is opened instead — a second island, with
      // its own row-rendering code. The context menu is gone first: both carry
      // the same rows, so a popup still closing would double every locator below
      await page.keyboard.press('Escape')
      await expect(page.getByRole('menu')).toHaveCount(0)
      await page
        .locator('[role="menubar"] [data-slot="menubar-trigger"]', { hasText: 'View' })
        .click()

      // THEN: It draws the same radio rows and the same heading
      await expect(densityRow(page, 'Comfortable')).toHaveAttribute('aria-checked', 'true')
      await expect(densityRow(page, 'Spacious')).toHaveAttribute('aria-checked', 'false')
      await expect(page.getByRole('menu').getByText('Row density', { exact: true })).toBeVisible()
      await expect(page.getByRole('menuitem', { name: 'Row density' })).toHaveCount(0)
    }
  )
})

/**
 * APP-PAGES-DROPDOWN-MENU-025 — a menubar is one keyboard stop whose arrow keys
 * move between its menus, as in a desktop application's menu bar: ArrowRight /
 * ArrowLeft move the focus between the triggers (wrapping at either end), and
 * with a menu open they close it and open the neighbour in its place.
 */
const expectDropdown025 = async ({
  startServerWithSchema,
  page,
}: Pick<SpecContext, 'startServerWithSchema' | 'page'>): Promise<void> => {
  // GIVEN: an editor page with a File / Edit / View menubar
  await startServerWithSchema({
    name: 'test-app',
    pages: [
      {
        id: '1',
        name: 'editor',
        path: '/editor',
        meta: { lang: 'en-US', title: 'Editor', description: 'The document editor' },
        components: [
          {
            type: 'menubar',
            props: {
              id: 'editor-bar',
              menus: [
                { label: 'File', items: [{ label: 'New document' }, { label: 'Export PDF' }] },
                { label: 'Edit', items: [{ label: 'Undo' }, { label: 'Find and replace' }] },
                { label: 'View', items: [{ label: 'Zoom in' }, { label: 'Show ruler' }] },
              ],
            },
          },
        ],
      },
    ],
  })
  await page.goto('/editor')
  // The shadcn `data-slot` names the trigger whatever role the bar gives it;
  // the placeholder draws no trigger, so this locator's retry is the hydration wait
  const trigger = (label: string) =>
    page.getByRole('menubar').locator('[data-slot="menubar-trigger"]').filter({ hasText: label })
  await expect(trigger('File')).toBeVisible()

  // WHEN: the File trigger has the keyboard focus and ArrowRight is pressed
  await trigger('File').focus()
  await expect(trigger('File')).toBeFocused()
  await page.keyboard.press('ArrowRight')

  // THEN: the focus moves to the next menu's trigger
  await expect(trigger('Edit')).toBeFocused()

  // WHEN: ArrowLeft is pressed
  await page.keyboard.press('ArrowLeft')

  // THEN: the focus moves back to File, and one more ArrowLeft wraps round to View
  await expect(trigger('File')).toBeFocused()
  await page.keyboard.press('ArrowLeft')
  await expect(trigger('View')).toBeFocused()
  await page.keyboard.press('ArrowRight')
  await expect(trigger('File')).toBeFocused()

  // WHEN: the File menu is open and ArrowRight is pressed
  await page.keyboard.press('Enter')
  await expect(page.getByRole('menuitem', { name: 'Export PDF' })).toBeVisible()
  await page.keyboard.press('ArrowRight')

  // THEN: the File menu closes and the Edit menu opens in its place
  await expect(page.getByRole('menuitem', { name: 'Find and replace' })).toBeVisible()
  await expect(page.getByRole('menuitem', { name: 'Export PDF' })).toHaveCount(0)

  // WHEN: ArrowLeft is pressed with the Edit menu open
  await page.keyboard.press('ArrowLeft')

  // THEN: the File menu opens again in its place
  await expect(page.getByRole('menuitem', { name: 'Export PDF' })).toBeVisible()
  await expect(page.getByRole('menuitem', { name: 'Find and replace' })).toHaveCount(0)
}

test.describe('US-PAGES-NAVIGATION-002: moving between the menus of a menubar', () => {
  test(
    "APP-PAGES-DROPDOWN-MENU-025: in a menubar, ArrowRight moves to the next menu's trigger and ArrowLeft back, wrapping, and with a menu open they open the adjacent menu",
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: an editor page with a File / Edit / View menubar
      // WHEN: a trigger has the focus and the arrow keys are pressed, then again with a menu open
      // THEN: the focus moves between the triggers, wrapping, and an open menu
      // hands over to its neighbour. See {@link expectDropdown025}.
      await expectDropdown025({ startServerWithSchema, page })
    }
  )
})

// ── A menu that switches the colour theme ─────────────────────────────────────
//
// An account menu is where an app puts "Theme". A run of items whose action is `{ type: theme,
// value }` is one radio group whose checked row is the reader's current choice, read when the menu
// opens.

/** An account menu offering the three themes under a heading, then a plain row. */
const accountThemeMenuApp = {
  name: 'test-app',
  pages: [
    {
      id: '1',
      name: 'orders',
      path: '/orders',
      meta: { lang: 'en-US', title: 'Orders', description: 'Order list' },
      components: [
        {
          type: 'dropdown-menu',
          triggerLabel: 'Account',
          props: { id: 'account-trigger' },
          menuItems: [
            { label: 'Theme', heading: true },
            { label: 'Light', action: { type: 'theme', value: 'light' } },
            { label: 'Dark', action: { type: 'theme', value: 'dark' } },
            { label: 'System', action: { type: 'theme', value: 'system' } },
            { separator: true },
            { label: 'Profile', action: { type: 'navigate', path: '/profile' } },
          ],
        },
        { type: 'text', element: 'h1', content: 'Orders' },
      ],
    },
  ],
} as const

/** Open the account menu once its island has mounted. */
const openAccountMenu = async (page: Page): Promise<void> => {
  await waitForIslandReady(page, '[data-island="dropdown-menu"]')
  await page.locator('#account-trigger').click()
  await expect(page.getByRole('menu')).toBeVisible()
}

/** One of the three theme rows, as the radio item the menu must expose. */
const themeRow = (page: Page, name: string) => page.getByRole('menuitemradio', { name })

test.describe('US-PAGES-NAVIGATION-002: a menu that switches the colour theme', () => {
  test(
    'APP-PAGES-DROPDOWN-MENU-026: menu items whose action is a theme are one radio group checked on the current theme, and choosing one switches the page theme and remembers it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: an order list whose account menu offers Light, Dark and System,
      // read by a visitor whose device is light and who has chosen nothing yet
      await page.emulateMedia({ colorScheme: 'light' })
      await startServerWithSchema(accountThemeMenuApp)
      await page.goto('/orders')
      const html = page.locator('html')
      await expect(html).not.toHaveClass(/(^|\s)dark(\s|$)/)

      // WHEN: the reader opens the account menu
      await openAccountMenu(page)

      // THEN: the three themes are radio items, System checked — the current
      // choice, since nothing is stored
      await expect(themeRow(page, 'Light')).toHaveAttribute('aria-checked', 'false')
      await expect(themeRow(page, 'Dark')).toHaveAttribute('aria-checked', 'false')
      await expect(themeRow(page, 'System')).toHaveAttribute('aria-checked', 'true')
      // AND — THE CONTROL: the plain row stays a plain menu item
      await expect(page.getByRole('menuitem', { name: 'Profile' })).toBeVisible()

      // WHEN: the reader chooses Dark
      await themeRow(page, 'Dark').click()

      // THEN: the page turns dark at once, and the choice is stored where the
      // theme-toggle stores it, so the boot script applies it on the next page
      await expect(html).toHaveClass(/(^|\s)dark(\s|$)/)
      expect(await page.evaluate(() => window.localStorage.getItem('theme'))).toBe('dark')

      // AND: after a reload the page is served dark and the menu checks Dark
      await page.reload()
      await expect(html).toHaveClass(/(^|\s)dark(\s|$)/)
      await openAccountMenu(page)
      await expect(themeRow(page, 'Dark')).toHaveAttribute('aria-checked', 'true')
      await expect(themeRow(page, 'System')).toHaveAttribute('aria-checked', 'false')

      // WHEN: the reader chooses Light
      await themeRow(page, 'Light').click()

      // THEN: the page is light, Light is stored, and the menu checks Light
      await expect(html).not.toHaveClass(/(^|\s)dark(\s|$)/)
      expect(await page.evaluate(() => window.localStorage.getItem('theme'))).toBe('light')
      await expect(themeRow(page, 'Light')).toHaveAttribute('aria-checked', 'true')

      // WHEN: the reader chooses System on a device that has turned dark
      // (a radio row keeps the menu open, as -022 pins)
      await page.emulateMedia({ colorScheme: 'dark' })
      await themeRow(page, 'System').click()

      // THEN: the stored choice is forgotten and the page follows the device
      expect(await page.evaluate(() => window.localStorage.getItem('theme'))).toBeNull()
      await expect(html).toHaveClass(/(^|\s)dark(\s|$)/)
    }
  )
})

// ── A menu item runs every action a page button runs ────────────────────────
//
// A page header keeps its secondary actions in one « More »: Import a file and
// Download a copy beside a primary Add. `MenuItemSchema.action` accepts both shapes, and the menu
// runs both. Each spec below asserts the OUTCOME the button gives — the import wizard and the row
// it writes, the file saved under its name, the item kept from a reader the table would refuse —
// never merely a closed menu.

const DEALS_TABLE = {
  id: 1,
  name: 'deals',
  fields: [
    { id: 1, name: 'title', type: 'single-line-text' as const },
    { id: 2, name: 'owner', type: 'single-line-text' as const },
  ],
  permissions: { read: 'all' as const, create: ['admin'] },
}

const DEAL_SEED =
  "INSERT INTO deals (id, title, owner) VALUES (100, 'Acme renewal', 'Ines'), (101, 'Globex pilot', 'Marc')"

const DEALS_ADMIN = { email: 'lead@deals.test', password: 'LeadPass123!', name: 'Sales lead' }
const DEALS_MEMBER = { email: 'rep@deals.test', password: 'RepPass123!', name: 'Sales rep' }

/** A pipeline page whose header folds Import a file and Download a copy into one « More ». */
const pipelineMoreApp = {
  name: 'pipeline-more',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [DEALS_TABLE],
  pages: [
    {
      name: 'pipeline',
      path: '/pipeline',
      meta: { lang: 'en-GB', title: 'Pipeline', description: 'Open deals' },
      components: [
        {
          type: 'dropdown-menu',
          triggerLabel: 'More',
          props: { id: 'pipeline-more' },
          menuItems: [
            { label: 'Import a file', action: { action: 'openImport', table: 'deals' } },
            {
              label: 'Download a copy',
              action: {
                type: 'fetch',
                mode: 'download',
                url: '/api/tables/deals/export?format=csv',
                filename: 'deals.csv',
              },
            },
          ],
        },
        {
          type: 'table',
          props: { 'aria-label': 'Deals' },
          dataSource: { table: 'deals' },
          columns: [
            { field: 'title', label: 'Title' },
            { field: 'owner', label: 'Owner' },
          ],
        },
      ],
    },
  ],
} as const

/** Open the pipeline header's « More » once its island has mounted. */
const openPipelineMore = async (page: Page): Promise<void> => {
  await page.goto('/pipeline')
  await waitForIslandReady(page, '[data-island="dropdown-menu"]')
  await page.getByRole('button', { name: 'More', exact: true }).click()
}

test.describe('US-PAGES-NAVIGATION-002: a menu item runs what a page button runs', () => {
  test(
    'APP-PAGES-DROPDOWN-MENU-027: a menu item whose action is openImport opens the table’s import wizard, and the rows it imports are written to that table',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, signIn }) => {
      // GIVEN: the pipeline, read by the sales lead, who may create deals
      await startServerWithSchema(pipelineMoreApp, { adminBootstrap: DEALS_ADMIN })
      await signIn({ email: DEALS_ADMIN.email, password: DEALS_ADMIN.password })
      await executeQuery(DEAL_SEED)

      // WHEN: she picks Import a file from « More »
      await openPipelineMore(page)
      await page.getByRole('menuitem', { name: 'Import a file' }).click()

      // THEN: the import wizard opens, as the Import button opens it
      const dialog = page.getByRole('dialog')
      await expect(dialog).toBeVisible()

      // WHEN: she imports a CSV of one deal through it
      const chooser = page.waitForEvent('filechooser')
      await dialog.getByText(/upload.*csv|browse/i).click()
      await (
        await chooser
      ).setFiles({
        name: 'deals.csv',
        mimeType: 'text/csv',
        buffer: Buffer.from('title,owner\nHooli merger,Ines'),
      })
      await dialog.getByRole('button', { name: /next|continue/i }).click()
      await dialog.getByRole('button', { name: /^import without/i }).click()

      // THEN: the deal is written to the table the item names
      await expect(page.getByText(/1.*record.*imported|imported.*1/i)).toBeVisible()
      const written = await executeQuery(
        "SELECT count(*) AS n FROM deals WHERE title = 'Hooli merger'"
      )
      expect(Number(written.rows[0].n)).toBe(1)
    }
  )

  test(
    'APP-PAGES-DROPDOWN-MENU-028: a menu item whose action is a fetch in download mode saves the file the endpoint answers, under the name the action gives it',
    { tag: ['@spec', '@domain:pages'] },
    // A fetch item goes through the button's fetch executor, which honours `mode: download`, so the
    // « More » a page header folds its Download into saves the file.
    async ({ page, startServerWithSchema, executeQuery, signIn }) => {
      // GIVEN: the pipeline holding two deals, read by the sales lead
      await startServerWithSchema(pipelineMoreApp, { adminBootstrap: DEALS_ADMIN })
      await signIn({ email: DEALS_ADMIN.email, password: DEALS_ADMIN.password })
      await executeQuery(DEAL_SEED)

      // WHEN: she picks Download a copy from « More »
      await openPipelineMore(page)
      const download = page.waitForEvent('download')
      await page.getByRole('menuitem', { name: 'Download a copy' }).click()

      // THEN: a file named deals.csv is saved, holding both deals, as the
      // download button saves it
      const file = await download
      expect(file.suggestedFilename()).toBe('deals.csv')
      const body = await (await file.createReadStream()).toArray()
      const csv = Buffer.concat(body as Buffer[]).toString('utf-8')
      expect(csv).toContain('Acme renewal')
      expect(csv).toContain('Globex pilot')
    }
  )

  test(
    'APP-PAGES-DROPDOWN-MENU-029: an openImport menu item is offered only to a reader the table lets create records, as the Import button is',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, signUp, signIn }) => {
      // GIVEN: the pipeline, whose deals only admins may create
      await startServerWithSchema(pipelineMoreApp, { adminBootstrap: DEALS_ADMIN })
      await executeQuery(DEAL_SEED)

      // WHEN: a sales rep, who may read the deals but not create one, opens « More »
      await signUp(DEALS_MEMBER)
      await signIn({ email: DEALS_MEMBER.email, password: DEALS_MEMBER.password })
      await openPipelineMore(page)

      // THEN: Download a copy is offered and Import a file is not: offering an
      // import the records API would refuse is a dead end
      await expect(page.getByRole('menuitem', { name: 'Download a copy' })).toBeVisible()
      await expect(page.getByRole('menuitem', { name: 'Import a file' })).toHaveCount(0)

      // WHEN: the sales lead opens the same menu
      await signIn({ email: DEALS_ADMIN.email, password: DEALS_ADMIN.password })
      await openPipelineMore(page)

      // THEN: Import a file is there (the positive control)
      await expect(page.getByRole('menuitem', { name: 'Import a file' })).toBeVisible()
    }
  )
})
