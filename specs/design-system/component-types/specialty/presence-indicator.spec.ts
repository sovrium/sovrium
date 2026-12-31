/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import {
  expectBoxShadowDrawn,
  expectTokenBound,
  expectTokenValue,
} from '@/specs/fixtures/token-contract'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Design-System Theming Guarantees — Specialty (Presence Indicator)
 *
 * Source: src/presentation/islands/presence-indicator-island.tsx
 *         src/presentation/render/page/dynamic-page.tsx (SSR marker
 *           `data-island="presence-indicator"`, emitted on `presence: true`)
 *         src/infrastructure/css/theme/default-theme-layer.ts
 *
 * Reference: shadcn/ui Avatar. The indicator is drawn as shadcn/ui's avatar
 * group: each viewer is a small avatar showing a photo or initials on the
 * muted fill, with an online badge in the primary colour, ringed by the page
 * background. The parts are read through their `data-slot` names; the colours
 * through the token contract (`specs/fixtures/token-contract.ts`).
 *
 *  - ISLAND-DEFAULTS  (-001) zero-config draws the initials on the muted fill,
 *                            ringed, with a primary online badge.
 *  - ISLAND-RETHEME   (-002) an author `primary` colour recolors the badge and
 *                            an author `muted` colour the initials fill.
 *  - ANATOMY          (-003) the parts carry shadcn/ui's names, and each avatar
 *                            is named by its viewer.
 *
 * Presence seeding: an avatar only renders once the SSE
 * `/api/realtime/presence` stream emits a user. The proven harness (see
 * `specs/records-api/real-time-subscriptions/presence-awareness.spec.ts`) is: a
 * page with `presence: true` plus a `createAuthenticatedUser({ name })` — the
 * authenticated visitor's OWN browser connection emits a presence entry for
 * themselves, so an avatar for them renders. The user has no `avatarUrl`, so
 * the avatar shows its initials fallback rather than an `<img>`.
 *
 * The SSR placeholder is EMPTY, so the hydration wait gates on
 * `[data-island="presence-indicator"][data-island-ready]` COMBINED with a
 * hydrated avatar keyed on `[data-presence-user-id]` — present ONLY once the
 * live island has reconciled a presence entry, never in the SSR skeleton.
 */

const PRESENCE_ISLAND = '[data-island="presence-indicator"]'

/** Colour roles: the `--color-*` theme variable first, the shadcn variable as fallback. */
const PRIMARY_TOKENS = ['--color-primary', '--primary'] as const
const MUTED_TOKENS = ['--color-muted', '--muted'] as const
const MUTED_FOREGROUND_TOKENS = ['--color-muted-foreground', '--muted-foreground'] as const

/** Builds a single-page app with presence enabled (drives the presence island). */
function presenceAppSchema(design?: Record<string, unknown>) {
  return {
    name: 'island-theming-presence-indicator',
    ...(design ? { design } : {}),
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    pages: [
      {
        id: '1',
        name: 'tasks',
        path: '/tasks',
        presence: true,
        components: [{ type: 'table', dataSource: { table: 'tasks' } }],
      },
    ],
    tables: [
      { id: 1, name: 'tasks', fields: [{ id: 1, name: 'title', type: 'single-line-text' }] },
    ],
  } as const
}

/**
 * Wait for the presence-indicator island to hydrate AND reconcile a presence
 * entry, then return the live avatar and its parts.
 */
async function waitForPresenceAvatar(page: Page) {
  await page
    .locator(`${PRESENCE_ISLAND}[data-island-ready]`)
    .first()
    .waitFor({ state: 'attached', timeout: 15_000 })
  const avatar = page.locator(`${PRESENCE_ISLAND} [data-presence-user-id]`).first()
  await avatar.waitFor({ state: 'visible', timeout: 15_000 })
  return {
    avatar,
    fallback: avatar.locator('[data-slot="avatar-fallback"]'),
    badge: avatar.locator('[data-slot="avatar-badge"]'),
  }
}

test.describe('US-THEMING-ISLANDS-SPECIALTY-PRESENCE-INDICATOR: Presence Indicator Theming Guarantees', () => {
  // ==========================================================================
  // CONTRACT 1 — ISLAND-DEFAULTS: zero-config draws a finished avatar.
  // ==========================================================================

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-PRESENCE-INDICATOR-001: zero-config presence draws each viewer as an avatar, the initials on the muted fill, ringed, with a primary online badge',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: a presence-enabled page with NO design tokens set — pure zero-config
      await startServerWithSchema(presenceAppSchema())
      await createAuthenticatedUser({
        email: 'alice@example.com',
        password: 'AlicePass123!',
        name: 'Alice',
      })

      // WHEN: Alice visits the page and the presence island hydrates and
      // reconciles her own presence entry
      await page.goto('/tasks')
      const { avatar, fallback, badge } = await waitForPresenceAvatar(page)

      // THEN: her initials sit on the muted fill, written in the muted foreground
      await expect(fallback).toHaveText('AL')
      await expectTokenBound(fallback, 'background-color', MUTED_TOKENS)
      await expectTokenBound(fallback, 'color', MUTED_FOREGROUND_TOKENS)

      // AND: the avatar is set off from the page by a ring
      await expectBoxShadowDrawn(avatar, true)

      // AND: the online badge is painted in the primary colour
      await expect(badge).toBeVisible()
      await expectTokenBound(badge, 'background-color', PRIMARY_TOKENS)
    }
  )

  // ==========================================================================
  // CONTRACT 2 — ISLAND-RETHEME: author colours reach the badge and the initials.
  // ==========================================================================

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-PRESENCE-INDICATOR-002: an author primary colour recolors the online badge and an author muted colour the initials fill',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: a presence-enabled page with distinctive author `primary` and
      // `muted` colours
      await startServerWithSchema(
        presenceAppSchema({ colors: { primary: '#16a34a', muted: '#fde68a' } })
      )
      await createAuthenticatedUser({
        email: 'bob@example.com',
        password: 'BobPass123!',
        name: 'Bob',
      })

      // WHEN: Bob visits the page and the presence island hydrates and
      // reconciles his own presence entry
      await page.goto('/tasks')
      const { fallback, badge } = await waitForPresenceAvatar(page)

      // THEN: the online badge is drawn, and is the configured green
      await expect(badge).toHaveCount(1)
      await expectTokenValue(badge, PRIMARY_TOKENS, '#16a34a')
      await expectTokenBound(badge, 'background-color', PRIMARY_TOKENS)

      // AND: the initials fill is the configured amber
      await expectTokenValue(fallback, MUTED_TOKENS, '#fde68a')
      await expectTokenBound(fallback, 'background-color', MUTED_TOKENS)
    }
  )

  // ==========================================================================
  // CONTRACT 3 — ANATOMY: the parts carry shadcn/ui's names.
  // ==========================================================================

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-PRESENCE-INDICATOR-003: should name the indicator parts as the shadcn/ui Avatar does, each avatar named by its viewer',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: a presence-enabled page, visited by Chloé Martin
      await startServerWithSchema(presenceAppSchema())
      await createAuthenticatedUser({
        email: 'chloe@example.com',
        password: 'ChloePass123!',
        name: 'Chloé Martin',
      })

      // WHEN: she visits the page and the indicator reconciles her presence
      await page.goto('/tasks')
      const { avatar, fallback, badge } = await waitForPresenceAvatar(page)

      // THEN: the indicator names itself, keeping its test id, label and count
      const indicator = page.getByTestId('presence-indicator')
      await expect(indicator).toHaveAttribute('data-slot', 'presence-indicator')
      await expect(indicator).toHaveAttribute('aria-label', 'Users viewing this page')
      await expect(indicator).toHaveAttribute('data-presence-count', '1')

      // AND: it holds one avatar group, which holds her one avatar
      const group = indicator.locator('[data-slot="avatar-group"]')
      await expect(group).toHaveCount(1)
      await expect(group.locator('[data-slot="avatar"]')).toHaveCount(1)

      // AND: her avatar is a small avatar keyed by her id, named by her
      await expect(avatar).toHaveAttribute('data-slot', 'avatar')
      await expect(avatar).toHaveAttribute('data-size', 'sm')
      await expect(avatar).toHaveAttribute('title', 'Chloé Martin')
      await expect(indicator.getByText('Chloé Martin')).toHaveCount(1)

      // AND: it shows her initials in the fallback and carries the online badge
      await expect(fallback).toHaveText('CM')
      await expect(badge).toHaveCount(1)
    }
  )
})

// ============================================================================
// @regression — combined presence-indicator theming workflow.
// Consolidates every @spec contract in this file as a test.step() section.
// ============================================================================

test.describe('US-THEMING-ISLANDS-SPECIALTY-PRESENCE-INDICATOR: Presence Indicator Theming Regression', () => {
  test(
    'APP-DESIGN-SYSTEM-COMPONENT-PRESENCE-INDICATOR-REGRESSION: zero-config and author-token presence chip stays styled',
    { tag: ['@regression', '@domain:theme'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser }) => {
      await test.step('APP-DESIGN-SYSTEM-COMPONENT-PRESENCE-INDICATOR-001: zero-config presence draws each viewer as an avatar, the initials on the muted fill, ringed, with a primary online badge', async () => {
        await startServerWithSchema(presenceAppSchema())
        await createAuthenticatedUser({
          email: 'alice@example.com',
          password: 'AlicePass123!',
          name: 'Alice',
        })
        await page.goto('/tasks')
        const { avatar, fallback, badge } = await waitForPresenceAvatar(page)
        await expect(fallback).toHaveText('AL')
        await expectTokenBound(fallback, 'background-color', MUTED_TOKENS)
        await expectBoxShadowDrawn(avatar, true)
        await expectTokenBound(badge, 'background-color', PRIMARY_TOKENS)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-PRESENCE-INDICATOR-003: should name the indicator parts as the shadcn/ui Avatar does, each avatar named by its viewer', async () => {
        const indicator = page.getByTestId('presence-indicator')
        await expect(indicator).toHaveAttribute('data-slot', 'presence-indicator')
        await expect(
          indicator.locator('[data-slot="avatar-group"] [data-slot="avatar"]')
        ).toHaveCount(1)
        await expect(indicator.locator('[data-slot="avatar"]')).toHaveAttribute('title', 'Alice')
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-PRESENCE-INDICATOR-002: an author primary colour recolors the online badge and an author muted colour the initials fill', async () => {
        await startServerWithSchema(
          presenceAppSchema({ colors: { primary: '#16a34a', muted: '#fde68a' } })
        )
        await createAuthenticatedUser({
          email: 'bob@example.com',
          password: 'BobPass123!',
          name: 'Bob',
        })
        await page.goto('/tasks')
        const { fallback, badge } = await waitForPresenceAvatar(page)
        await expect(badge).toHaveCount(1)
        await expectTokenValue(badge, PRIMARY_TOKENS, '#16a34a')
        await expectTokenBound(badge, 'background-color', PRIMARY_TOKENS)
        await expectTokenValue(fallback, MUTED_TOKENS, '#fde68a')
        await expectTokenBound(fallback, 'background-color', MUTED_TOKENS)
      })
    }
  )
})
