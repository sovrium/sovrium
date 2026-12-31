/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test } from '@/specs/fixtures'
import { expectTokenBound, expectTokenValue } from '@/specs/fixtures/token-contract'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Design-System Theming Guarantees — Forms & Chat (Auth Form)
 *
 * Source: src/presentation/islands/auth-form/auth-form-island.tsx
 *         src/presentation/render/elements/
 *           auth-form-renderer.tsx (SSR marker `data-island="auth-form"`)
 *         src/presentation/design/button-default-classes.ts
 *           (the shared recipe that paints the submit button, SSR and island)
 *         src/infrastructure/css/theme/default-theme-layer.ts
 *
 * @spec contracts locking the cross-cutting styling guarantees for the prebuilt
 * `auth-form` island.
 *
 *  - ISLAND-DEFAULTS         zero-config renders a styled, non-transparent
 *                            submit button.
 *  - ISLAND-RETHEME   (Q2a)  a `design.colors.primary` override recolors the
 *                            canonical primary role on the submit button.
 *
 * ## What these assert, and what they deliberately do not
 *
 * They assert the PAINT — the colour ROLE the background and the label bind, read through the
 * shared token-contract helper — and name no class anywhere. A spec that names the class fails
 * when the recipe moves even where the guarantee is intact; a spec that measures the paint fails
 * only when the guarantee actually breaks.
 *
 * The submit button is painted by `computeButtonDefaultClasses` — the same
 * recipe that paints a schema-authored `{ type: 'button' }`, and the same one
 * the SSR skeleton uses — so the skeleton, the hydrated island and the page
 * component cannot drift apart, and nothing repaints at hydration.
 *
 * The `auth-form` island hydrates via auth-ACTION detection (a `form` component
 * whose `action.type === 'auth'`), NOT via a top-level `type` literal — so it is
 * NOT a member of `ISLAND_COMPONENT_TYPES`; the auth-form-renderer emits the
 * `data-island="auth-form"` marker directly and the island is EAGERLY imported
 * (synchronous mount). An authored `design.colors.primary` reaches
 * `--primary` through the author bridge, which is the variable the recipe
 * reads, so the override recolors the button.
 *
 * The submit button is present in both the SSR markup and the hydrated island,
 * so the wait keys on `[data-island="auth-form"][data-island-ready]` + the
 * form's submit button (a `button[type="submit"]` scoped under the auth-action
 * form) — never a bare role query.
 */

/** The submit button fill binds the primary role. */
const PRIMARY_TOKENS = ['--color-primary', '--primary'] as const
/** Its label binds the ink paired with the primary role. */
const PRIMARY_FOREGROUND_TOKENS = ['--color-primary-foreground', '--primary-foreground'] as const

/** Builds a login auth-form app schema (hydrates via auth-action detection). */
function authFormAppSchema(design?: Record<string, unknown>) {
  return {
    name: 'island-theming-auth-form',
    ...(design ? { design } : {}),
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    pages: [
      {
        id: '1',
        name: 'login',
        path: '/',
        components: [
          {
            type: 'form',
            props: { id: 'af-login', 'data-testid': 'af-login' },
            action: { type: 'auth', method: 'login', strategy: 'email' },
          },
        ],
      },
    ],
  } as const
}

/**
 * Wait for the auth-form island to hydrate and return the submit button locator.
 *
 * `auth-form` is eagerly imported, so it mounts synchronously and sets
 * `[data-island-ready]` quickly — but we still combine the marker with the
 * hydrated form's submit button (`button[type="submit"]` scoped under the
 * island wrapper) rather than a bare `getByRole('button')` query, so the wait
 * targets the live submit button specifically.
 */
async function waitForAuthSubmit(page: Page) {
  await page
    .locator('[data-island="auth-form"][data-island-ready]')
    .first()
    .waitFor({ state: 'attached', timeout: 15_000 })
  const submit = page.locator('[data-island="auth-form"] button[type="submit"]').first()
  await submit.waitFor({ state: 'visible', timeout: 15_000 })
  return submit
}

test.describe('US-THEMING-ISLANDS-FORMS-CHAT-AUTH-FORM: Auth Form Theming Guarantees', () => {
  // ==========================================================================
  // CONTRACT 1 — ISLAND-DEFAULTS: zero-config renders a styled submit btn.
  // ==========================================================================

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-AI-003: zero-config auth-form renders a styled, non-transparent submit button',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an auth login form with NO design tokens set — pure zero-config.
      await startServerWithSchema(authFormAppSchema())

      // WHEN: the page renders and the auth-form island hydrates.
      await page.goto('/')
      const submit = await waitForAuthSubmit(page)

      // THEN: the submit button surface paints the primary role — the styled
      // primary CTA the button recipe paints, never nothing.
      await expectTokenBound(submit, 'background-color', PRIMARY_TOKENS)

      // AND: the button label paints the ink paired with that role — legible
      // against the filled CTA.
      await expectTokenBound(submit, 'color', PRIMARY_FOREGROUND_TOKENS)
    }
  )

  // ==========================================================================
  // CONTRACT 2 — ISLAND-RETHEME (Q2a): theme.colors.primary recolors the CTA.
  // ==========================================================================

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-AI-004: design.colors.primary recolors the auth-form submit button',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an auth login form with a distinctive author `primary` token.
      await startServerWithSchema(authFormAppSchema({ colors: { primary: '#16a34a' } }))

      // WHEN: the page renders and the auth-form island hydrates.
      await page.goto('/')
      const submit = await waitForAuthSubmit(page)

      // THEN: the primary role carries the configured green, and the submit
      // button surface paints it — the authored `primary` flows through to the
      // form CTA.
      await expectTokenValue(submit, PRIMARY_TOKENS, '#16a34a')
      await expectTokenBound(submit, 'background-color', PRIMARY_TOKENS)
    }
  )
})

// ============================================================================
// @regression — combined auth-form theming workflow.
// Consolidates every @spec contract in this file as a test.step() section.
// ============================================================================

test.describe('US-THEMING-ISLANDS-FORMS-CHAT-AUTH-FORM: Auth Form Theming Regression', () => {
  test(
    'APP-DESIGN-SYSTEM-COMPONENT-AI-AUTH-FORM-REGRESSION: zero-config and author-token auth-form submit button stays styled',
    { tag: ['@regression', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      await test.step('APP-DESIGN-SYSTEM-COMPONENT-AI-003: zero-config auth-form renders a styled, non-transparent submit button', async () => {
        await startServerWithSchema(authFormAppSchema())
        await page.goto('/')
        const submit = await waitForAuthSubmit(page)
        await expectTokenBound(submit, 'background-color', PRIMARY_TOKENS)
        await expectTokenBound(submit, 'color', PRIMARY_FOREGROUND_TOKENS)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-AI-004: design.colors.primary recolors the auth-form submit button', async () => {
        await startServerWithSchema(authFormAppSchema({ colors: { primary: '#16a34a' } }))
        await page.goto('/')
        const submit = await waitForAuthSubmit(page)
        await expectTokenValue(submit, PRIMARY_TOKENS, '#16a34a')
        await expectTokenBound(submit, 'background-color', PRIMARY_TOKENS)
      })
    }
  )
})
