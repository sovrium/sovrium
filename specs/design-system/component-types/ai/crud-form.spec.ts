/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { expectTokenBound, expectTokenValue } from '@/specs/fixtures/token-contract'
import type { Locator, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Design-System Theming Guarantees — Forms & Chat (CRUD Form)
 *
 * Source: src/presentation/islands/parts/crud-form/field-chrome-classes.ts
 *           (`CONTROL_CLASS` → shadcn/ui's Input recipe, `border-input …`)
 *         src/presentation/islands/parts/crud-form/layout.tsx
 *           (the submit button)
 *         src/presentation/render/elements/crud-form/
 *           crud-form-renderer.tsx (SSR marker `data-island="crud-form"`)
 *         src/presentation/design/button-default-classes.ts
 *           (the shared recipe that paints it, SSR and island)
 *         src/infrastructure/css/theme/default-theme-layer.ts
 *
 * @spec contracts locking the cross-cutting styling guarantees for the prebuilt
 * `crud-form` island.
 *
 *  - ISLAND-DEFAULTS         zero-config renders a styled, non-transparent field
 *                            input (`border-input`) and submit button.
 *  - ISLAND-RETHEME   (Q2a)  a `design.colors.input` override recolors the field
 *                            input border AND a `design.colors.primary` override
 *                            recolors the submit button fill.
 *
 * ## What these assert, and what they deliberately do not
 *
 * They assert the PAINT — the colour ROLE the background, the border and the label bind, read
 * through the shared token-contract helper — and name no class anywhere. A spec that names the
 * class fails when the recipe moves even where the guarantee is intact; a spec that measures the
 * paint fails only when the guarantee actually breaks.
 *
 * The submit button is painted by `computeButtonDefaultClasses` — the same
 * recipe that paints a schema-authored `{ type: 'button' }` — so the island and
 * the page component cannot drift apart.
 *
 * The `crud-form` island hydrates via a `form` component whose
 * `action.type === 'crud'` (NOT a top-level `type` literal), so the
 * crud-form-renderer emits the `data-island="crud-form"` marker directly with a
 * progressive-enhancement SSR skeleton. That skeleton contains BOTH a native
 * `<input>` (no class — painted only by the global `input,select,textarea`
 * element rule) AND a `<button type="submit">` carrying no island marker.
 * Because the SSR submit button shares the `button[type="submit"]` shape, the
 * hydration wait must NEVER key on a bare role/type query — it gates on
 * `[data-island="crud-form"][data-island-ready]` COMBINED with the hydrated
 * button's `data-crud-submit` attribute, which the island writes and the skeleton does not. That
 * attribute exists to be a STABLE hook: a paint class would break the locator whenever the button
 * is restyled.
 */

/** The post the edit form opens on. */
const SEED_POST = "INSERT INTO posts (title) VALUES ('Spring launch')"

/**
 * A field's edge binds shadcn's input role (`border-input`), the role every
 * field shares — not the border role, which edges cards and separators. The
 * neutral default paints the two the same grey, so only an authored
 * `design.colors.input` tells them apart.
 */
const INPUT_TOKENS = ['--color-input', '--input'] as const
/** The submit button fill binds the primary role. */
const PRIMARY_TOKENS = ['--color-primary', '--primary'] as const
/** Its label binds the ink paired with the primary role. */
const PRIMARY_FOREGROUND_TOKENS = ['--color-primary-foreground', '--primary-foreground'] as const

/**
 * Asserts the element actually draws a border. Every element paints its border
 * colour in the border role whether or not it has a border, so a colour read
 * alone cannot tell a bordered control from a borderless one: the box can.
 */
async function expectDrawnBorder(locator: Locator): Promise<void> {
  const borderBox = await locator.evaluate(
    (el) => (el as HTMLElement).offsetHeight - (el as HTMLElement).clientHeight
  )
  expect(borderBox, 'the element draws a border').toBeGreaterThan(0)
}

/**
 * Builds a crud EDIT form app schema over post 1 (hydrates via crud-action
 * detection — a page form creates no rows, and the edit form draws the
 * same island). The bound `posts` table has a `title` single-line-text field,
 * so the form renders a text `<input>` carrying the `border-input` class.
 */
function crudFormAppSchema(design?: Record<string, unknown>) {
  return {
    name: 'island-theming-crud-form',
    ...(design ? { design } : {}),
    tables: [
      {
        name: 'posts',
        fields: [{ name: 'title', type: 'single-line-text', required: true }],
        permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      },
    ],
    pages: [
      {
        id: '1',
        name: 'edit-post',
        path: '/posts/:id',
        components: [
          {
            type: 'form',
            props: { id: 'cf-create', 'data-testid': 'cf-create' },
            dataSource: { table: 'posts', mode: 'single', param: 'id' },
            action: { type: 'crud', operation: 'update', table: 'posts' },
          },
        ],
      },
    ],
  } as const
}

/**
 * Wait for the crud-form island to hydrate and return the LIVE submit button and
 * the LIVE field input.
 *
 * The crud-form mounts behind a post-hydration boundary, so `[data-island-ready]`
 * is set only after React mounts. We combine that marker with the hydrated
 * submit button keyed on `data-crud-submit` — the SSR skeleton submit button
 * carries no island attribute, so this marker is present ONLY on the hydrated
 * island button, never the skeleton. The field input is then scoped inside the
 * same island marker.
 *
 * Keyed on an ATTRIBUTE rather than on a paint class deliberately: a class would make the locator
 * a hostage of how the button happens to be styled.
 */
async function waitForCrudForm(page: Page): Promise<{ submit: Locator; input: Locator }> {
  await page
    .locator('[data-island="crud-form"][data-island-ready]')
    .first()
    .waitFor({ state: 'attached', timeout: 15_000 })
  const submit = page
    .locator('[data-island="crud-form"] button[type="submit"][data-crud-submit]')
    .first()
  await submit.waitFor({ state: 'visible', timeout: 15_000 })
  const input = page.locator('[data-island="crud-form"] input[name="title"]').first()
  await input.waitFor({ state: 'visible', timeout: 15_000 })
  return { submit, input }
}

test.describe('US-THEMING-ISLANDS-FORMS-CHAT-CRUD-FORM: CRUD Form Theming Guarantees', () => {
  // ==========================================================================
  // CONTRACT 1 — ISLAND-DEFAULTS: zero-config renders styled chrome.
  // ==========================================================================

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-AI-005: zero-config crud-form renders a styled, non-transparent field input and submit button',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a crud create form with NO design tokens set — pure zero-config.
      await startServerWithSchema(crudFormAppSchema())

      // WHEN: the page renders and the crud-form island hydrates.
      await executeQuery(SEED_POST)
      await page.goto('/posts/1')
      const { submit, input } = await waitForCrudForm(page)

      // THEN: the field input draws a border, painted in the input role — the
      // styled control surface, never nothing.
      await expectDrawnBorder(input)
      await expectTokenBound(input, 'border-top-color', INPUT_TOKENS)

      // AND: the submit button surface paints the primary role — the filled
      // primary CTA the button recipe paints, never nothing.
      await expectTokenBound(submit, 'background-color', PRIMARY_TOKENS)

      // AND: the button label paints the ink paired with that role — legible
      // against the filled CTA.
      await expectTokenBound(submit, 'color', PRIMARY_FOREGROUND_TOKENS)
    }
  )

  // ==========================================================================
  // CONTRACT 2 — ISLAND-RETHEME (Q2a): author border + primary tokens recolor
  // the crud-form field input border and the submit button fill.
  // ==========================================================================

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-AI-006: design.colors.input + primary recolor the crud-form input border and submit button',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a crud create form with distinctive author `input` + `primary` tokens.
      await startServerWithSchema(
        crudFormAppSchema({ colors: { input: '#dc2626', primary: '#16a34a' } })
      )

      // WHEN: the page renders and the crud-form island hydrates.
      await executeQuery(SEED_POST)
      await page.goto('/posts/1')
      const { submit, input } = await waitForCrudForm(page)

      // THEN: the input role carries the configured red, and the field input
      // border paints it — the author input token reached the control chrome.
      await expectTokenValue(input, INPUT_TOKENS, '#dc2626')
      await expectTokenBound(input, 'border-top-color', INPUT_TOKENS)

      // AND: the primary role carries the configured green, and the submit
      // button surface paints it — the authored `primary` flows through to the
      // form CTA.
      await expectTokenValue(submit, PRIMARY_TOKENS, '#16a34a')
      await expectTokenBound(submit, 'background-color', PRIMARY_TOKENS)
    }
  )
})

// ============================================================================
// @regression — combined crud-form theming workflow.
// Consolidates every @spec contract in this file as a test.step() section.
// ============================================================================

test.describe('US-THEMING-ISLANDS-FORMS-CHAT-CRUD-FORM: CRUD Form Theming Regression', () => {
  test(
    'APP-DESIGN-SYSTEM-COMPONENT-AI-CRUD-FORM-REGRESSION: zero-config and author-token crud-form chrome stays styled',
    { tag: ['@regression', '@domain:theme'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      await test.step('APP-DESIGN-SYSTEM-COMPONENT-AI-005: zero-config crud-form renders a styled, non-transparent field input and submit button', async () => {
        await startServerWithSchema(crudFormAppSchema())
        await executeQuery(SEED_POST)
        await page.goto('/posts/1')
        const { submit, input } = await waitForCrudForm(page)
        await expectDrawnBorder(input)
        await expectTokenBound(input, 'border-top-color', INPUT_TOKENS)
        await expectTokenBound(submit, 'background-color', PRIMARY_TOKENS)
        await expectTokenBound(submit, 'color', PRIMARY_FOREGROUND_TOKENS)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-AI-006: design.colors.input + primary recolor the crud-form input border and submit button', async () => {
        await startServerWithSchema(
          crudFormAppSchema({ colors: { input: '#dc2626', primary: '#16a34a' } })
        )
        await executeQuery(SEED_POST)
        await page.goto('/posts/1')
        const { submit, input } = await waitForCrudForm(page)
        await expectTokenValue(input, INPUT_TOKENS, '#dc2626')
        await expectTokenBound(input, 'border-top-color', INPUT_TOKENS)
        await expectTokenValue(submit, PRIMARY_TOKENS, '#16a34a')
        await expectTokenBound(submit, 'background-color', PRIMARY_TOKENS)
      })
    }
  )
})
