/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import {
  expectTokenBound,
  expectTokenNotBound,
  expectTokenValue,
  isTokenBound,
} from '@/specs/fixtures/token-contract'
import type { Locator, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Design-System Theming Guarantees — Form Controls (Select)
 *
 * Source: src/presentation/islands/select-island.tsx
 *         src/presentation/islands/{checkbox,radio,switch,toggle,toggle-group,
 *                                    slider,tabs,accordion}-island.tsx
 *         src/infrastructure/css/theme/default-theme-layer.ts
 *
 * These lock the cross-cutting styling guarantees for the prebuilt form-control islands,
 * exercised through the `select` island — the representative standalone-
 * hydrating form control (`select` is a member of `ISLAND_COMPONENT_TYPES`,
 * so a select-only page emits the hydration bundle on its own).
 *
 *  - FIELD EDGE      the select trigger is shadcn/ui's `SelectTrigger`: it
 *                    sits on the page surface (`bg-transparent`) and draws its
 *                    edge in the input role (`border-input`), which
 *                    `design.colors.input` recolors; its text is `foreground`.
 *  - OPEN LIST       the open surface is `SelectContent`
 *                    (`data-slot="select-content"`, `bg-popover`); the selected
 *                    row carries the check, the highlighted row paints the
 *                    accent role (`design.colors.accent`).
 *  - TOGGLES         a toggle rests transparent and paints the muted role only
 *                    once pressed; base-nova's toggle group spaces its items
 *                    apart and draws no shared frame.
 *
 * NOTE — representative-control rationale: `select` is chosen first because it
 * paints canonical role tokens in a deterministic, interaction-free resting
 * state (the trigger's field edge) AND exposes its open-state roles (the
 * popover surface, the accent highlight) once opened. The remaining controls each get
 * their own contract below:
 *   - `tabs` / `accordion` hydrate standalone (members of ISLAND_COMPONENT_TYPES).
 *     The `tabs` active-tab TRIGGER keys on `data-[selected]:text-primary`, but
 *     this Base UI version emits `data-active` (not `data-selected`) on the
 *     active trigger — a pre-existing attribute mismatch — so the trigger-text
 *     recolor never applies. The `Tabs.Indicator` bar (`bg-primary`) is used
 *     instead as the reliable primary-role proof (it recolors regardless).
 *   - `slider`, `checkbox`, `switch`, `radio-group`, `toggle`, `toggle-group`
 *     are NOT members of `ISLAND_COMPONENT_TYPES`, so they only hydrate when
 *     hosted alongside a standalone island. They are hosted
 *     here via `controlWithHostSchema` (select host = bundle trigger).
 *
 * Every styling assertion is a TOKEN-CONTRACT read (the behavioural
 * contract): the control paints the colour role the customisation contract
 * binds (`--color-primary`, `--color-border`, …, with the shadcn variable
 * as fallback), never a literal pixel or a class string. Elements are located by
 * role, ARIA state or `data-*`, never by class.
 */

/** Token candidates per colour role: the `--color-*` theme variable first, the shadcn variable as fallback. */
const PRIMARY = ['--color-primary', '--primary'] as const
const BORDER = ['--color-border', '--border'] as const
/** A field's edge (select trigger): shadcn's input role, shared by every field. */
const INPUT = ['--color-input'] as const
const FOREGROUND = ['--color-foreground', '--foreground'] as const
/** The highlighted option row: shadcn's accent role. */
const ACCENT = ['--color-accent'] as const
const POPOVER = ['--color-popover', '--popover'] as const
const MUTED = ['--color-muted', '--muted'] as const

/**
 * Some part of `scope` paints `tokens` on `property` — the anatomy-independent
 * form of "this control binds the role", for parts (a slider's filled track, a
 * selected radio's dot, an option's check mark) that expose no role or
 * `data-*` of their own.
 */
async function expectSomePartBound(
  scope: Locator,
  property: Parameters<typeof isTokenBound>[1],
  tokens: readonly string[]
): Promise<void> {
  await expect
    .poll(
      async () => {
        for (const part of [scope, ...(await scope.locator('*').all())]) {
          if (await isTokenBound(part, property, tokens)) return true
        }
        return false
      },
      { message: `some part paints ${property} from ${tokens.join(', ')}`, timeout: 10_000 }
    )
    .toBe(true)
}

/** Builds a select-only app schema; `design` is spread in when provided. */
function selectAppSchema(design?: Record<string, unknown>) {
  return {
    name: 'island-theming-form-controls',
    ...(design ? { design } : {}),
    pages: [
      {
        id: '1',
        name: 'home',
        path: '/',
        components: [
          {
            type: 'select',
            props: {
              id: 'fc-select',
              'data-testid': 'fc-select',
              label: 'Plan',
              placeholder: 'Choose a plan',
            },
            options: [
              { label: 'Starter', value: 'starter' },
              { label: 'Pro', value: 'pro' },
            ],
            defaultValue: 'starter',
          },
        ],
      },
    ],
  } as const
}

/** Wait for the standalone select island to finish hydrating its interactive trigger. */
async function waitForSelectHydrated(page: Page): Promise<void> {
  await page
    .locator('[data-island="select"][data-island-ready]')
    .first()
    .waitFor({ state: 'attached', timeout: 15_000 })
  // The island is lazy()-loaded behind a Suspense boundary, so the interactive
  // trigger appears slightly after the data-island-ready flag is set. Wait for
  // the hydrated Base UI trigger SPECIFICALLY — a `<button role="combobox">` —
  // never `getByRole('combobox')`: the SSR skeleton is a native `<select>` whose
  // IMPLICIT combobox role the ARIA engine also resolves, so a role-based wait
  // returns on the un-hydrated skeleton under load and the assertion then
  // measures the unstyled native control (transparent background → false fail).
  await page
    .locator('button[role="combobox"]')
    .first()
    .waitFor({ state: 'visible', timeout: 15_000 })
}

/**
 * Builds a tabs-only app schema; `design` is spread in when provided.
 *
 * `tabs` is a member of ISLAND_COMPONENT_TYPES, so a tabs-only page emits the
 * hydration bundle on its own. The schema places `defaultTab` / `panels` at
 * the component top level (siblings of `props`); each entry of `panels[]`
 * becomes one tab via `buildTabsItems`.
 */
function tabsAppSchema(design?: Record<string, unknown>) {
  return {
    name: 'island-theming-tabs',
    ...(design ? { design } : {}),
    pages: [
      {
        id: '1',
        name: 'settings',
        path: '/',
        components: [
          {
            type: 'tabs',
            props: { id: 'fc-tabs', 'data-testid': 'fc-tabs' },
            tabsOrientation: 'horizontal',
            defaultTab: 'account',
            panels: [
              { id: 'account', label: 'Account', body: 'Account settings panel content' },
              { id: 'security', label: 'Security', body: 'Security settings panel content' },
            ],
          },
        ],
      },
    ],
  } as const
}

/** Wait for the standalone tabs island to finish hydrating its interactive tablist. */
async function waitForTabsHydrated(page: Page): Promise<void> {
  await page
    .locator('[data-island="tabs"][data-island-ready]')
    .first()
    .waitFor({ state: 'attached', timeout: 15_000 })
  // The island is lazy()-loaded behind Suspense, so the role=tab triggers appear
  // slightly after the data-island-ready flag is set.
  await page.getByRole('tab', { name: 'Account' }).waitFor({ state: 'visible', timeout: 15_000 })
}

/**
 * Builds an accordion-only app schema; `design` is spread in when provided.
 *
 * `accordion` is a member of ISLAND_COMPONENT_TYPES, so an accordion-only page
 * emits the hydration bundle on its own. The schema places `accordionType` /
 * `defaultOpen` / `children` at the component top level; each `container` child
 * becomes one panel via `buildAccordionItems`.
 */
function accordionAppSchema(design?: Record<string, unknown>) {
  return {
    name: 'island-theming-accordion',
    ...(design ? { design } : {}),
    pages: [
      {
        id: '1',
        name: 'faq',
        path: '/',
        components: [
          {
            type: 'accordion',
            props: { id: 'fc-accordion', 'data-testid': 'fc-accordion' },
            accordionType: 'single',
            defaultOpen: ['general-info'],
            children: [
              {
                type: 'container',
                element: 'section',
                props: { id: 'general-info' },
                content: {
                  title: 'What is Sovrium?',
                  body: 'Sovrium is a configuration-driven application platform.',
                },
              },
              {
                type: 'container',
                element: 'section',
                props: { id: 'pricing' },
                content: {
                  title: 'How much does it cost?',
                  body: 'Sovrium is free for internal use.',
                },
              },
            ],
          },
        ],
      },
    ],
  } as const
}

/** Wait for the standalone accordion island to finish hydrating its first trigger. */
async function waitForAccordionHydrated(page: Page): Promise<void> {
  await page
    .locator('[data-island="accordion"][data-island-ready]')
    .first()
    .waitFor({ state: 'attached', timeout: 15_000 })
  await page
    .getByRole('button', { name: 'What is Sovrium?' })
    .waitFor({ state: 'visible', timeout: 15_000 })
}

// ============================================================================
// HOST-CONTEXT helpers for the form-control islands that DON'T hydrate
// standalone.
//
// `slider`, `checkbox`, `switch`, `radio-group`, `toggle`, and `toggle-group`
// are NOT members of `ISLAND_COMPONENT_TYPES`, so a page containing only one of
// them never emits the island hydration bundle on its own — the SSR placeholder
// renders a gray skeleton and nothing hydrates. The bootstrap script (`mountIslands` in
// island-client.tsx)
// hydrates EVERY `[data-island]` marker once the bundle is present, so hosting
// the control alongside a `select` (which IS a member of
// `ISLAND_COMPONENT_TYPES`) injects the `<script>` and the control then hydrates
// in the context it actually appears. The select host renders below the control
// and is never asserted — it is purely the bundle trigger.
// ============================================================================

/** A minimal `select` host that triggers island-bundle injection on the page. */
const SELECT_HOST = {
  type: 'select',
  props: { id: 'fc-host-select', 'data-testid': 'fc-host-select', label: 'Host' },
  options: [
    { label: 'Alpha', value: 'alpha' },
    { label: 'Beta', value: 'beta' },
  ],
  defaultValue: 'alpha',
} as const

/**
 * Builds a single-control page that hosts `control` alongside the select bundle
 * trigger; `design` is spread in when provided. The control's interactive island
 * is the asserted subject; the select host is never asserted.
 */
function controlWithHostSchema(control: Record<string, unknown>, design?: Record<string, unknown>) {
  return {
    name: 'island-theming-form-control',
    ...(design ? { design } : {}),
    pages: [
      {
        id: '1',
        name: 'home',
        path: '/',
        components: [control, { ...SELECT_HOST }],
      },
    ],
  } as const
}

/**
 * Wrap a component node in a content-width frame carrying `bg-background`, so
 * the control sits on the themed surface rather than on the transparent
 * document body — a `block` island wrapper otherwise spans 1280px around a
 * ~140px control. Scope assertions to `[data-testid="capture-frame"]`.
 */
function captureFrame(child: Record<string, unknown>): Record<string, unknown> {
  return {
    type: 'container',
    props: { 'data-testid': 'capture-frame', className: 'inline-block bg-background p-6' },
    children: [child],
  }
}

/**
 * Wait for a hosted control island to finish hydrating its interactive Base UI
 * element.
 *
 * `data-island-ready` is set synchronously the moment React mounts, but the
 * island sits behind a `React.lazy` + Suspense boundary, so the interactive
 * Base UI element only replaces the SSR skeleton once the lazy chunk resolves
 * (a few hundred ms later). We therefore wait for the marker AND for the
 * `selector` that uniquely identifies the hydrated element — otherwise a role
 * query can match the SSR skeleton's `<input disabled>` placeholder instead of
 * the hydrated control. `selector` is scoped under the island wrapper.
 */
async function waitForControlHydrated(
  page: Page,
  islandType: string,
  selector: string
): Promise<void> {
  await page
    .locator(`[data-island="${islandType}"][data-island-ready]`)
    .first()
    .waitFor({ state: 'attached', timeout: 15_000 })
  await page
    .locator(`[data-island="${islandType}"] ${selector}`)
    .first()
    .waitFor({ state: 'visible', timeout: 15_000 })
}

test.describe('US-THEMING-ISLANDS-FORM-CONTROLS: Form Controls (Select) Theming Guarantees', () => {
  // ==========================================================================
  // CONTRACT 1 — the field edge. shadcn/ui's `SelectTrigger` sits on the page
  // surface (`bg-transparent`) and draws its edge in the INPUT role
  // (`border-input`), the role every field shares. The neutral default paints
  // `--color-input` and `--color-border` the same grey, so a zero-config read
  // could not tell the two roles apart: the author sets `design.colors.input`
  // and the border has to follow it — and must NOT follow the generic border.
  // ==========================================================================

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-FORM-CONTROLS-001: the select trigger draws a field border that design.colors.input recolors',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an app whose only design token is a distinctive input colour.
      await startServerWithSchema(selectAppSchema({ colors: { input: '#dc2626' } }))

      // WHEN: the page renders and the select island hydrates.
      await page.goto('/')
      await waitForSelectHydrated(page)

      const trigger = page.locator('button[role="combobox"]').first()
      await expect(trigger).toBeVisible()
      await expect(trigger).toHaveAttribute('data-slot', 'select-trigger')

      // THEN: the trigger draws an edge at all — a colour read on a border of
      // zero width would pass on a control that draws no frame.
      await expect(trigger).not.toHaveCSS('border-top-width', '0px')

      // AND: the author input colour reached the input role, and the edge
      // paints that role rather than the generic border role.
      await expectTokenValue(trigger, INPUT, '#dc2626')
      await expectTokenBound(trigger, 'border-color', INPUT)
      await expectTokenNotBound(trigger, 'border-color', BORDER)

      // AND: the value text binds the foreground role, so it stays legible on
      // whatever surface the field sits on.
      await expectTokenBound(trigger, 'color', FOREGROUND)
    }
  )

  // ==========================================================================
  // CONTRACT 2 — the open list. shadcn/ui's `SelectItem` pins a check to the
  // end of the SELECTED row, and paints the HIGHLIGHTED row (pointer or
  // keyboard) in the accent role (`data-highlighted:bg-accent`). The check
  // itself paints `currentColor`, so the colour role the author reaches is the
  // highlight's.
  // ==========================================================================

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-FORM-CONTROLS-010: the selected option shows its check and design.colors.accent recolors the highlighted option',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a theme that sets a distinctive accent, and a select whose
      // current value is "Starter".
      await startServerWithSchema(selectAppSchema({ colors: { accent: '#16a34a' } }))

      // WHEN: the page renders, the select hydrates, and the dropdown opens.
      await page.goto('/')
      await waitForSelectHydrated(page)
      await page.locator('button[role="combobox"]').first().click()

      // THEN: the selected row carries the check, and the other row does not —
      // the pair is what makes "shows its check" mean the selection.
      const selected = page.getByRole('option', { name: 'Starter' })
      const other = page.getByRole('option', { name: 'Pro' })
      await expect(selected).toBeVisible()
      await expect(selected).toHaveAttribute('aria-selected', 'true')
      await expect(selected).toHaveAttribute('data-slot', 'select-item')
      await expect(selected.locator('svg')).toBeVisible()
      await expect(other.locator('svg')).toHaveCount(0)

      // WHEN: the reader points at the other option.
      await other.hover()
      await expect(other).toHaveAttribute('data-highlighted', '')

      // THEN: the author accent reached the accent role, and the highlighted
      // row paints it as its background.
      await expectTokenValue(other, ACCENT, '#16a34a')
      await expectTokenBound(other, 'background-color', ACCENT)
    }
  )

  // ==========================================================================
  // CONTRACT 2b — OPEN-STATE: the open option-list surface. In
  // shadcn/ui's anatomy the surface is `SelectContent`
  // (`data-slot="select-content"`, Base UI's popup, role `presentation`); the
  // `[role="listbox"]` inside it is the transparent list of rows.
  // ==========================================================================

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-FORM-CONTROLS-011: opening the select paints a popover-role surface around the option list',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a zero-config select (the open option-list surface is styled by
      // the always-present v1 default token layer — no theme needed).
      await startServerWithSchema(selectAppSchema())

      // WHEN: the page renders, the select hydrates, and the dropdown opens.
      await page.goto('/')
      await waitForSelectHydrated(page)
      await page.locator('button[role="combobox"]').first().click()

      // The surface exists only once the list is open (Base UI portals it), so
      // waiting for it is the precise opened-overlay gate.
      const surface = page.locator('[data-slot="select-content"]').first()
      await expect(surface).toBeVisible()

      // THEN: the surface binds the popover role — a transparent popup paints
      // no colour at all and fails this read.
      await expectTokenBound(surface, 'background-color', POPOVER)

      // AND: the listbox lives inside that surface, with both options legible.
      await expect(surface.getByRole('listbox')).toBeVisible()
      await expect(surface.getByRole('option', { name: 'Starter' })).toBeVisible()
      await expect(surface.getByRole('option', { name: 'Pro' })).toBeVisible()
    }
  )

  // ==========================================================================
  // CONTRACT 3 — tabs. The active-tab indicator (Base UI `Tabs.Indicator`,
  // `role="presentation"` inside the tablist) binds the primary role, so a
  // `design.colors.primary` recolor is the canonical primary-role proof.
  // ==========================================================================

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-FORM-CONTROLS-002: zero-config tabs render legible triggers and a design.colors.primary recolors the active-tab indicator',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a theme that sets ONLY a distinctive primary — the rest of the
      // tablist must stay styled by the always-present v1 default token layer.
      await startServerWithSchema(tabsAppSchema({ colors: { primary: '#16a34a' } }))

      // WHEN: the page renders and the tabs island hydrates.
      await page.goto('/')
      await waitForTabsHydrated(page)

      const account = page.getByRole('tab', { name: 'Account' })
      const security = page.getByRole('tab', { name: 'Security' })
      await expect(account).toBeVisible()
      await expect(security).toBeVisible()

      // THEN: the active-tab indicator paints the primary role, which carries
      // the configured green. (The indicator bar is a thin strip Playwright
      // reports `hidden`, so wait for `attached`.)
      const indicator = page.getByRole('tablist').locator('[role="presentation"]').first()
      await indicator.waitFor({ state: 'attached', timeout: 15_000 })
      await expectTokenValue(indicator, PRIMARY, '#16a34a')
      await expectTokenBound(indicator, 'background-color', PRIMARY)

      // AND: both triggers stay real tabs with their selection state exposed —
      // the default tab is selected, the other is not.
      await expect(account).toHaveAttribute('aria-selected', 'true')
      await expect(security).toHaveAttribute('aria-selected', 'false')
    }
  )

  // ==========================================================================
  // CONTRACT 4 — accordion. The accordion root binds the border role (no
  // primary role in the resting state), so the canonical author-intent proof is
  // a `design.colors.border` recolor.
  // ==========================================================================

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-FORM-CONTROLS-003: zero-config accordion renders a styled surface and a design.colors.border recolors its chrome',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a theme with an explicit author `border` token — the rest of the
      // accordion must stay styled by the v1 default token layer.
      await startServerWithSchema(accordionAppSchema({ colors: { border: '#dc2626' } }))

      // WHEN: the page renders and the accordion island hydrates.
      await page.goto('/')
      await waitForAccordionHydrated(page)

      // The Accordion.Root carries the component's testid and is a descendant
      // of the [data-island] marker (which the descendant combinator excludes).
      const root = page.locator('[data-island="accordion"] [data-testid="fc-accordion"]').first()
      await expect(root).toBeVisible()

      // THEN: the author border reached the border role, and the accordion
      // chrome paints that role — author surface intent flows through.
      await expectTokenValue(root, BORDER, '#dc2626')
      await expectTokenBound(root, 'border-color', BORDER)

      // AND: the first panel trigger text binds the foreground role.
      const trigger = page.getByRole('button', { name: 'What is Sovrium?' })
      await expectTokenBound(trigger, 'color', FOREGROUND)
    }
  )

  // ==========================================================================
  // CONTRACT 5 — slider (hosted): the filled track binds the primary role, so
  // a `design.colors.primary` recolor is the canonical primary-role proof.
  // Slider does not hydrate standalone (not in ISLAND_COMPONENT_TYPES), so it
  // is hosted alongside a select bundle trigger.
  // ==========================================================================

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-FORM-CONTROLS-004: design.colors.primary recolors the slider filled-track indicator',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a hosted slider and a distinctive primary.
      await startServerWithSchema(
        controlWithHostSchema(
          {
            type: 'slider',
            props: { id: 'fc-slider', 'data-testid': 'fc-slider', label: 'Volume' },
            min: 0,
            max: 100,
            defaultValue: 60,
            showValue: true,
          },
          { colors: { primary: '#16a34a' } }
        )
      )

      // WHEN: the page renders and the hosted slider island hydrates (the
      // hydrated root carries `[role="group"]`; the SSR skeleton has none).
      await page.goto('/')
      await waitForControlHydrated(page, 'slider', '[role="group"]')

      // THEN: the author primary reached the primary role, and a part of the
      // hydrated slider (its filled track) paints it as a background.
      const slider = page.locator('[data-island="slider"] [role="group"]').first()
      await expectTokenValue(slider, PRIMARY, '#16a34a')
      await expectSomePartBound(slider, 'background-color', PRIMARY)
    }
  )

  // ==========================================================================
  // CONTRACT 6 — checkbox (hosted): a CHECKED checkbox binds the primary role
  // on its surface.
  // ==========================================================================

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-FORM-CONTROLS-005: design.colors.primary recolors the checked checkbox surface',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a hosted checkbox rendered CHECKED and a distinctive primary.
      await startServerWithSchema(
        controlWithHostSchema(
          {
            type: 'checkbox',
            props: {
              id: 'fc-checkbox',
              'data-testid': 'fc-checkbox',
              label: 'Subscribe to updates',
            },
            checked: true,
          },
          { colors: { primary: '#16a34a' } }
        )
      )

      // WHEN: the page renders and the hosted checkbox island hydrates (the
      // hydrated control is a `[role="checkbox"]`; the SSR skeleton is a
      // disabled native `<input>` which we must not match).
      await page.goto('/')
      await waitForControlHydrated(page, 'checkbox', '[role="checkbox"]')

      const checkbox = page.locator('[data-island="checkbox"] [role="checkbox"]').first()
      await expect(checkbox).toBeVisible()
      await expect(checkbox).toHaveAttribute('aria-checked', 'true')

      // THEN: the checked surface paints the primary role, which carries the
      // configured green.
      await expectTokenValue(checkbox, PRIMARY, '#16a34a')
      await expectTokenBound(checkbox, 'background-color', PRIMARY)
    }
  )

  // ==========================================================================
  // CONTRACT 7 — switch (hosted): a CHECKED switch track binds the primary role.
  // ==========================================================================

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-FORM-CONTROLS-006: design.colors.primary recolors the checked switch track',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a hosted switch rendered CHECKED and a distinctive primary.
      await startServerWithSchema(
        controlWithHostSchema(
          {
            type: 'switch',
            props: { id: 'fc-switch', 'data-testid': 'fc-switch', label: 'Email notifications' },
            checked: true,
          },
          { colors: { primary: '#16a34a' } }
        )
      )

      // WHEN: the page renders and the hosted switch island hydrates (the
      // hydrated track carries `[role="switch"]`; the SSR skeleton is a gray bar).
      await page.goto('/')
      await waitForControlHydrated(page, 'switch', '[role="switch"]')

      const toggle = page.locator('[data-island="switch"] [role="switch"]').first()
      await expect(toggle).toBeVisible()
      await expect(toggle).toHaveAttribute('aria-checked', 'true')

      // THEN: the checked track paints the primary role, which carries the
      // configured green.
      await expectTokenValue(toggle, PRIMARY, '#16a34a')
      await expectTokenBound(toggle, 'background-color', PRIMARY)
    }
  )

  // ==========================================================================
  // CONTRACT 8 — radio-group (hosted): the SELECTED option's indicator binds
  // the primary role.
  // ==========================================================================

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-FORM-CONTROLS-007: design.colors.primary recolors the selected radio indicator',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a hosted radio-group with a default selection and a distinctive
      // primary.
      await startServerWithSchema(
        controlWithHostSchema(
          {
            type: 'radio-group',
            props: { id: 'fc-radio', 'data-testid': 'fc-radio', label: 'Plan' },
            options: [
              { label: 'Free', value: 'free' },
              { label: 'Pro', value: 'pro' },
            ],
            defaultValue: 'free',
          },
          { colors: { primary: '#16a34a' } }
        )
      )

      // WHEN: the page renders and the hosted radio-group island hydrates (each
      // hydrated option carries `[role="radio"]`; the SSR skeleton is gray bars).
      await page.goto('/')
      await waitForControlHydrated(page, 'radio-group', '[role="radio"]')

      // The SELECTED radio is the one ARIA reports checked (`defaultValue: 'free'`).
      const selected = page
        .locator('[data-island="radio-group"] [role="radio"][aria-checked="true"]')
        .first()
      await expect(selected).toBeVisible()

      // THEN: the author primary reached the primary role, and the selected
      // option's indicator paints it as a background.
      await expectTokenValue(selected, PRIMARY, '#16a34a')
      await expectSomePartBound(selected, 'background-color', PRIMARY)
    }
  )

  // ==========================================================================
  // CONTRACT 9 — toggle-group (hosted). shadcn/ui's base-nova `ToggleGroup`
  // defaults to `spacing={2}`: its items stand APART, each a transparent
  // toggle, and the group draws no shared frame — so `design.colors.border`
  // reaches nothing here. The role an author reaches is the PRESSED item's
  // (`aria-pressed:bg-muted`), so the proof is a `design.colors.muted` recolor.
  // The item is pressed from the keyboard: a pointer press would leave the
  // pointer over it, and `hover:bg-muted` would paint the same role on its own.
  // ==========================================================================

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-FORM-CONTROLS-008: a toggle group draws its items apart with no shared frame, and design.colors.muted recolors the pressed item',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a hosted toggle-group with an explicit author `muted` token.
      await startServerWithSchema(
        controlWithHostSchema(
          {
            type: 'toggle-group',
            props: { id: 'fc-toggle-group', 'data-testid': 'fc-toggle-group' },
            toggleType: 'single',
            options: [
              { label: 'Left', value: 'left' },
              { label: 'Center', value: 'center' },
              { label: 'Right', value: 'right' },
            ],
          },
          { colors: { muted: '#fde68a' } }
        )
      )

      // WHEN: the page renders and the hosted toggle-group island hydrates (the
      // hydrated option toggles are buttons; the SSR skeleton is gray bars).
      await page.goto('/')
      await waitForControlHydrated(page, 'toggle-group', 'button')

      // The hydrated ToggleGroup root is a `role="group"` carrying the
      // component's testid, scoped under the island marker.
      const group = page.locator('[data-island="toggle-group"] [data-testid="fc-toggle-group"]')
      await expect(group).toBeVisible()
      await expect(group).toHaveAttribute('role', 'group')
      await expect(group).toHaveAttribute('data-slot', 'toggle-group')
      await expect(group).toHaveAttribute('data-spacing', '2')

      // THEN: the group draws no frame of its own …
      await expect(group).toHaveCSS('border-top-width', '0px')

      // … and its items stand apart: a gap separates one item from the next.
      const left = page.getByRole('button', { name: 'Left' })
      const center = page.getByRole('button', { name: 'Center' })
      const leftBox = await left.boundingBox()
      const centerBox = await center.boundingBox()
      expect(
        leftBox === null || centerBox === null ? -1 : centerBox.x - (leftBox.x + leftBox.width)
      ).toBeGreaterThan(0)

      // WHEN: the reader presses "Center" from the keyboard.
      await center.focus()
      await page.keyboard.press('Space')
      await expect(center).toHaveAttribute('aria-pressed', 'true')
      await expect(left).toHaveAttribute('aria-pressed', 'false')

      // THEN: the author muted colour reached the muted role, the pressed item
      // paints it, and the resting item does not.
      await expectTokenValue(center, MUTED, '#fde68a')
      await expectTokenBound(center, 'background-color', MUTED)
      await expectTokenNotBound(left, 'background-color', MUTED)
    }
  )

  // ==========================================================================
  // CONTRACT 10 — toggle (hosted): a single shadcn/ui `Toggle`. It rests
  // transparent (`bg-transparent`) and paints the muted role only once pressed
  // (`aria-pressed:bg-muted`). Pressed from the keyboard for the same reason
  // as above: a pointer left over it would paint `hover:bg-muted`.
  // ==========================================================================

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-FORM-CONTROLS-009: a zero-config toggle rests transparent and paints the muted role once pressed',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a hosted toggle, pure zero-config (no theme).
      await startServerWithSchema(
        controlWithHostSchema({
          type: 'toggle',
          props: { id: 'fc-toggle', 'data-testid': 'fc-toggle', content: 'Bold' },
        })
      )

      // WHEN: the page renders and the hosted toggle island hydrates (the
      // hydrated Toggle is an enabled `<button>`; the SSR skeleton is disabled).
      await page.goto('/')
      await waitForControlHydrated(page, 'toggle', 'button:not([disabled])')

      const toggle = page.locator('[data-island="toggle"] button:not([disabled])').first()
      await expect(toggle).toBeVisible()
      await expect(toggle).toHaveAttribute('data-slot', 'toggle')
      await expect(toggle).toHaveAttribute('aria-pressed', 'false')

      // THEN: at rest it paints no muted surface, and its label binds the
      // foreground role.
      await expectTokenNotBound(toggle, 'background-color', MUTED)
      await expectTokenBound(toggle, 'color', FOREGROUND)

      // WHEN: the reader presses it from the keyboard.
      await toggle.focus()
      await page.keyboard.press('Space')
      await expect(toggle).toHaveAttribute('aria-pressed', 'true')

      // THEN: the pressed toggle paints the muted role.
      await expectTokenBound(toggle, 'background-color', MUTED)
    }
  )
})

// ============================================================================
// @regression — combined select (form controls) theming workflow.
// Consolidates every @spec contract in this file as a test.step() section.
// ============================================================================

test.describe('US-THEMING-ISLANDS-FORM-CONTROLS: Form Controls Theming Regression', () => {
  test(
    'APP-DESIGN-SYSTEM-COMPONENT-FORM-CONTROLS-REGRESSION: zero-config and author-token select surfaces stay styled',
    { tag: ['@regression', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      await test.step('APP-DESIGN-SYSTEM-COMPONENT-FORM-CONTROLS-001: the select trigger draws a field border that design.colors.input recolors', async () => {
        await startServerWithSchema(selectAppSchema({ colors: { input: '#dc2626' } }))
        await page.goto('/')
        await waitForSelectHydrated(page)
        const trigger = page.locator('button[role="combobox"]').first()
        await expect(trigger).toBeVisible()
        await expect(trigger).not.toHaveCSS('border-top-width', '0px')
        await expectTokenValue(trigger, INPUT, '#dc2626')
        await expectTokenBound(trigger, 'border-color', INPUT)
        await expectTokenNotBound(trigger, 'border-color', BORDER)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-FORM-CONTROLS-010: the selected option shows its check and design.colors.accent recolors the highlighted option', async () => {
        await startServerWithSchema(selectAppSchema({ colors: { accent: '#16a34a' } }))
        await page.goto('/')
        await waitForSelectHydrated(page)
        await page.locator('button[role="combobox"]').first().click()
        const selected = page.getByRole('option', { name: 'Starter' })
        const other = page.getByRole('option', { name: 'Pro' })
        await expect(selected.locator('svg')).toBeVisible()
        await expect(other.locator('svg')).toHaveCount(0)
        await other.hover()
        await expect(other).toHaveAttribute('data-highlighted', '')
        await expectTokenValue(other, ACCENT, '#16a34a')
        await expectTokenBound(other, 'background-color', ACCENT)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-FORM-CONTROLS-011: opening the select paints a popover-role surface around the option list', async () => {
        await startServerWithSchema(selectAppSchema())
        await page.goto('/')
        await waitForSelectHydrated(page)
        await page.locator('button[role="combobox"]').first().click()
        const surface = page.locator('[data-slot="select-content"]').first()
        await expect(surface).toBeVisible()
        await expectTokenBound(surface, 'background-color', POPOVER)
        await expect(surface.getByRole('listbox')).toBeVisible()
        await expect(surface.getByRole('option', { name: 'Pro' })).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-FORM-CONTROLS-002: design.colors.primary recolors the active-tab indicator', async () => {
        await startServerWithSchema(tabsAppSchema({ colors: { primary: '#16a34a' } }))
        await page.goto('/')
        await waitForTabsHydrated(page)
        const indicator = page.getByRole('tablist').locator('[role="presentation"]').first()
        await indicator.waitFor({ state: 'attached', timeout: 15_000 })
        await expectTokenValue(indicator, PRIMARY, '#16a34a')
        await expectTokenBound(indicator, 'background-color', PRIMARY)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-FORM-CONTROLS-003: design.colors.border recolors the accordion chrome', async () => {
        await startServerWithSchema(accordionAppSchema({ colors: { border: '#dc2626' } }))
        await page.goto('/')
        await waitForAccordionHydrated(page)
        const root = page.locator('[data-island="accordion"] [data-testid="fc-accordion"]').first()
        await expect(root).toBeVisible()
        await expectTokenValue(root, BORDER, '#dc2626')
        await expectTokenBound(root, 'border-color', BORDER)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-FORM-CONTROLS-004: design.colors.primary recolors the slider filled-track indicator', async () => {
        await startServerWithSchema(
          controlWithHostSchema(
            {
              type: 'slider',
              props: { id: 'fc-slider', 'data-testid': 'fc-slider', label: 'Volume' },
              min: 0,
              max: 100,
              defaultValue: 60,
              showValue: true,
            },
            { colors: { primary: '#16a34a' } }
          )
        )
        await page.goto('/')
        await waitForControlHydrated(page, 'slider', '[role="group"]')
        const slider = page.locator('[data-island="slider"] [role="group"]').first()
        await expectTokenValue(slider, PRIMARY, '#16a34a')
        await expectSomePartBound(slider, 'background-color', PRIMARY)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-FORM-CONTROLS-005: design.colors.primary recolors the checked checkbox surface', async () => {
        await startServerWithSchema(
          controlWithHostSchema(
            captureFrame({
              type: 'checkbox',
              props: {
                id: 'fc-checkbox',
                'data-testid': 'fc-checkbox',
                label: 'Subscribe to updates',
              },
              checked: true,
            }),
            { colors: { primary: '#16a34a' } }
          )
        )
        await page.goto('/')
        await waitForControlHydrated(page, 'checkbox', '[role="checkbox"]')
        const checkbox = page.locator('[data-island="checkbox"] [role="checkbox"]').first()
        await expect(checkbox).toBeVisible()
        await expectTokenValue(checkbox, PRIMARY, '#16a34a')
        await expectTokenBound(checkbox, 'background-color', PRIMARY)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-FORM-CONTROLS-006: design.colors.primary recolors the checked switch track', async () => {
        await startServerWithSchema(
          controlWithHostSchema(
            captureFrame({
              type: 'switch',
              props: { id: 'fc-switch', 'data-testid': 'fc-switch', label: 'Email notifications' },
              checked: true,
            }),
            { colors: { primary: '#16a34a' } }
          )
        )
        await page.goto('/')
        await waitForControlHydrated(page, 'switch', '[role="switch"]')
        const toggle = page.locator('[data-island="switch"] [role="switch"]').first()
        await expect(toggle).toBeVisible()
        await expectTokenValue(toggle, PRIMARY, '#16a34a')
        await expectTokenBound(toggle, 'background-color', PRIMARY)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-FORM-CONTROLS-007: design.colors.primary recolors the selected radio indicator', async () => {
        await startServerWithSchema(
          controlWithHostSchema(
            {
              type: 'radio-group',
              props: { id: 'fc-radio', 'data-testid': 'fc-radio', label: 'Plan' },
              options: [
                { label: 'Free', value: 'free' },
                { label: 'Pro', value: 'pro' },
              ],
              defaultValue: 'free',
            },
            { colors: { primary: '#16a34a' } }
          )
        )
        await page.goto('/')
        await waitForControlHydrated(page, 'radio-group', '[role="radio"]')
        const selected = page
          .locator('[data-island="radio-group"] [role="radio"][aria-checked="true"]')
          .first()
        await expect(selected).toBeVisible()
        await expectTokenValue(selected, PRIMARY, '#16a34a')
        await expectSomePartBound(selected, 'background-color', PRIMARY)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-FORM-CONTROLS-008: a toggle group draws its items apart with no shared frame, and design.colors.muted recolors the pressed item', async () => {
        await startServerWithSchema(
          controlWithHostSchema(
            {
              type: 'toggle-group',
              props: { id: 'fc-toggle-group', 'data-testid': 'fc-toggle-group' },
              toggleType: 'single',
              options: [
                { label: 'Left', value: 'left' },
                { label: 'Center', value: 'center' },
                { label: 'Right', value: 'right' },
              ],
            },
            { colors: { muted: '#fde68a' } }
          )
        )
        await page.goto('/')
        await waitForControlHydrated(page, 'toggle-group', 'button')
        const group = page.locator('[data-island="toggle-group"] [data-testid="fc-toggle-group"]')
        await expect(group).toBeVisible()
        await expect(group).toHaveCSS('border-top-width', '0px')
        const center = page.getByRole('button', { name: 'Center' })
        await center.focus()
        await page.keyboard.press('Space')
        await expect(center).toHaveAttribute('aria-pressed', 'true')
        await expectTokenValue(center, MUTED, '#fde68a')
        await expectTokenBound(center, 'background-color', MUTED)
        await expectTokenNotBound(
          page.getByRole('button', { name: 'Left' }),
          'background-color',
          MUTED
        )
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-FORM-CONTROLS-009: a zero-config toggle rests transparent and paints the muted role once pressed', async () => {
        await startServerWithSchema(
          controlWithHostSchema({
            type: 'toggle',
            props: { id: 'fc-toggle', 'data-testid': 'fc-toggle', content: 'Bold' },
          })
        )
        await page.goto('/')
        await waitForControlHydrated(page, 'toggle', 'button:not([disabled])')
        const toggle = page.locator('[data-island="toggle"] button:not([disabled])').first()
        await expect(toggle).toBeVisible()
        await expectTokenNotBound(toggle, 'background-color', MUTED)
        await toggle.focus()
        await page.keyboard.press('Space')
        await expect(toggle).toHaveAttribute('aria-pressed', 'true')
        await expectTokenBound(toggle, 'background-color', MUTED)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-FORM-CONTROLS-012: a focused text input shows one ring and no offset ring', async () => {
        await startServerWithSchema(invoiceReferenceApp)
        await page.goto('/billing')
        const reference = page.getByRole('textbox', { name: 'Invoice reference' })
        await expect(reference).toBeVisible()
        await reference.focus()
        await expect(reference).toBeFocused()
        await expect.poll(() => visibleRings(reference)).toBe(1)
        await expectTokenBound(reference, 'border-top-color', RING)
      })
    }
  )
})

// ============================================================================
// One focus ring on a text input (APP-DESIGN-SYSTEM-COMPONENT-FORM-CONTROLS-012)
//
// Reference: shadcn/ui Input, base-nova style. A focused input shows ONE ring —
// `focus-visible:ring-3 ring-ring/50` beside a `border-ring` edge — and no
// second ring offset around it. A ring offset draws a gap in the page colour
// and a second ring outside it: two rings on one field.
// ============================================================================

/** The focus ring role, under its theme variable first. */
const RING = ['--color-ring', '--ring'] as const

/** A billing form with one text field, its label composed by `field`. */
const invoiceReferenceApp = {
  name: 'form-controls-focus-ring',
  pages: [
    {
      id: '1',
      name: 'billing',
      path: '/billing',
      meta: { lang: 'en-US', title: 'Billing', description: 'Invoice details' },
      components: [
        {
          type: 'field',
          fieldLabel: 'Invoice reference',
          children: [
            {
              type: 'input',
              inputType: 'text',
              props: { id: 'invoice-reference', placeholder: 'INV-2026-0042' },
            },
          ],
        },
      ],
    },
  ],
} as const

/**
 * The visible rings a box-shadow draws: its layers with a spread wider than
 * zero in a colour that is not fully transparent. Tailwind always writes its
 * three ring and shadow layers, so an unused one is a transparent 0px layer.
 */
const visibleRings = (locator: Locator): Promise<number> =>
  locator.evaluate((element) => {
    const shadow = getComputedStyle(element).boxShadow
    if (shadow === 'none') return 0
    const layers: string[] = []
    let depth = 0
    let current = ''
    for (const char of shadow) {
      if (char === '(') depth += 1
      if (char === ')') depth -= 1
      if (char === ',' && depth === 0) {
        layers.push(current.trim())
        current = ''
      } else current += char
    }
    layers.push(current.trim())
    return layers.filter((layer) => {
      const lengths = layer.match(/-?[\d.]+px/g) ?? []
      const spread = Number.parseFloat(lengths[3] ?? '0')
      const transparent = /rgba\([^)]*,\s*0\)|transparent/.test(layer)
      return spread > 0 && !transparent
    }).length
  })

test.describe('US-THEMING-ISLANDS-FORM-CONTROLS: one focus ring on a text input', () => {
  test(
    'APP-DESIGN-SYSTEM-COMPONENT-FORM-CONTROLS-012: a focused text input shows one ring, its edge in the ring colour, and no offset second ring',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a billing form with an invoice reference field
      await startServerWithSchema(invoiceReferenceApp)
      await page.goto('/billing')
      const reference = page.getByRole('textbox', { name: 'Invoice reference' })
      await expect(reference).toBeVisible()

      // THEN (control): at rest the input draws no ring
      expect(await visibleRings(reference)).toBe(0)

      // WHEN: the bookkeeper puts the caret in it (a text input matches
      // :focus-visible however it was focused)
      await reference.focus()
      await expect(reference).toBeFocused()

      // THEN: exactly one ring is drawn around it …
      await expect
        .poll(() => visibleRings(reference), { message: 'rings on the focused input' })
        .toBe(1)

      // … and its edge turns to the ring colour, as base-nova's does
      await expectTokenBound(reference, 'border-top-color', RING, {
        message: 'the focused input edge is the ring colour',
      })
    }
  )
})
