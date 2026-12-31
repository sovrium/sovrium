/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test } from '@/specs/fixtures'
import { expectTokenBound } from '@/specs/fixtures/token-contract'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Design-System Theming Guarantees — Specialty (Comments, count display)
 *
 * The subject is `comments` with `display: 'count'`, the inline total. It mounts the
 * `comment-count` island behind a `data-component="comment-count"` marker, and this file is named
 * for that island.
 *
 * Source: src/presentation/islands/comment-count-island.tsx
 *         src/presentation/render/registry/
 *           social-components.tsx (SSR placeholder; emits
 *           `data-island="comment-count"` ONLY when `table` + `recordId`
 *           both resolve)
 *         src/infrastructure/css/theme/default-theme-layer.ts
 *
 * These lock the cross-cutting styling guarantees for the prebuilt `comment-count` island.
 *
 *  - ISLAND-DEFAULTS         zero-config renders the count label in a real,
 *                            non-transparent foreground tone (`text-muted-foreground`
 *                            → `--color-foreground-muted`).
 *
 * A muted-foreground role guard, with NO exact-colour recolor assertion.
 * RATIONALE: the comment-count island is an inline text
 * label (`<span class="comment-count text-muted-foreground text-sm">`) — it
 * carries NO canonical surface role token (`bg-*` / `border-*` / `bg-primary`)
 * that resolves to a single author hex, so a DEFAULTS+RETHEME exact-rgb pair
 * (as used for the surface-bearing islands) does not apply. The defaults guard
 * proves the label paints the muted-foreground role.
 *
 * `comment-count` is a member of `ISLAND_COMPONENT_TYPES`, BUT its SSR
 * placeholder only emits `data-island="comment-count"` when BOTH `table` and
 * `recordId` resolve at SSR time (see social-components.tsx), so the schema
 * binds the component to a real table + record id.
 */

/** The count label binds the muted-foreground role. */
const MUTED_FOREGROUND_TOKENS = ['--color-muted-foreground', '--muted-foreground'] as const

/**
 * Builds a comment-count app schema bound to a table + record so the SSR
 * placeholder emits the `data-island="comment-count"` hydration marker.
 */
function commentCountAppSchema(design?: Record<string, unknown>) {
  return {
    name: 'island-theming-comment-count',
    ...(design ? { design } : {}),
    tables: [
      {
        id: '1',
        name: 'posts',
        fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
        permissions: { read: 'all', comment: 'all', create: 'all', update: 'all', delete: 'all' },
      },
    ],
    pages: [
      {
        id: '1',
        name: 'blog',
        path: '/',
        components: [
          {
            type: 'comments',
            display: 'count',
            props: {
              table: 'posts',
              recordId: 'rec-1',
              format: '{count} comments',
              'data-testid': 'sp-comment-count',
            },
          },
        ],
      },
    ],
  } as const
}

/**
 * Wait for the comment-count island to hydrate and return the INNER hydrated
 * `<span>` locator.
 *
 * The island mounts behind a `React.lazy` + Suspense boundary, so
 * `[data-island-ready]` is set only after the chunk resolves. `island-client`
 * mounts via `createRoot(markerEl)`, so the hydrated `<span data-component=
 * "comment-count">` renders as a child INSIDE the SSR marker span. We gate on
 * the ready marker, then select the inner hydrated span scoped under the
 * marker (the `text-muted-foreground` tone lives on it).
 */
async function waitForCommentCount(page: Page) {
  await page
    .locator('[data-island="comment-count"][data-island-ready]')
    .first()
    .waitFor({ state: 'attached', timeout: 15_000 })
  const inner = page
    .locator('[data-island="comment-count"] span[data-component="comment-count"]')
    .first()
  await inner.waitFor({ state: 'visible', timeout: 15_000 })
  return inner
}

test.describe('US-THEMING-ISLANDS-SPECIALTY-COMMENT-COUNT: Comment Count Theming Guarantees', () => {
  // ==========================================================================
  // CONTRACT 1 — ISLAND-DEFAULTS: zero-config renders a legible label.
  // ==========================================================================

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-COMMENT-COUNT-010: zero-config comment-count renders a legible, non-transparent label',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a record-bound comment-count component with NO design tokens set.
      await startServerWithSchema(commentCountAppSchema())

      // WHEN: the page renders and the comment-count island hydrates.
      await page.goto('/')
      const label = await waitForCommentCount(page)

      // THEN: the count label text paints the muted-foreground role (the styled,
      // legible count), never nothing.
      await expectTokenBound(label, 'color', MUTED_FOREGROUND_TOKENS)
    }
  )
})

// ============================================================================
// @regression — combined comment-count theming workflow.
// Consolidates every @spec contract in this file as a test.step() section.
// ============================================================================

test.describe('US-THEMING-ISLANDS-SPECIALTY-COMMENT-COUNT: Comment Count Theming Regression', () => {
  test(
    'APP-DESIGN-SYSTEM-COMPONENT-COMMENT-COUNT-REGRESSION: zero-config comment-count label stays styled',
    { tag: ['@regression', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      await test.step('APP-DESIGN-SYSTEM-COMPONENT-COMMENT-COUNT-010: zero-config comment-count renders a legible, non-transparent label', async () => {
        await startServerWithSchema(commentCountAppSchema())
        await page.goto('/')
        const label = await waitForCommentCount(page)
        await expectTokenBound(label, 'color', MUTED_FOREGROUND_TOKENS)
      })
    }
  )
})
