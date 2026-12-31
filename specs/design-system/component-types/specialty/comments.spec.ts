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
 * E2E Tests for Design-System Theming Guarantees — Specialty (Comments Thread)
 *
 * Source: src/presentation/islands/comments/comment-thread-island.tsx
 *         src/presentation/design/comments-default-classes.ts
 *           (`computeCommentThreadClasses` -> `border-[var(--border)]` +
 *            `bg-[var(--card)]` + `rounded-[var(--radius-md)]`)
 *         src/presentation/render/registry/
 *           social-components.tsx (SSR host; emits `data-island="comments"`
 *           ONLY when `table` + `recordId` both resolve)
 *         src/infrastructure/css/theme/default-theme-layer.ts
 *
 * These lock the cross-cutting styling guarantees for the prebuilt `comments` (comment-thread)
 * island — the HYDRATED thread surface, NOT the SSR empty-state placeholder.
 *
 *  - ISLAND-DEFAULTS         zero-config renders a styled, non-transparent
 *                            comment-thread surface (`bg-card`).
 *  - ISLAND-RETHEME   (Q2a)  a `design.colors.border` override recolors the
 *                            canonical thread border role (`border-border`).
 *  - ONE-FRAME        (Q2b)  the thread frame is drawn exactly ONCE across the
 *                            SSR/hydration boundary.
 *
 * `comments` is a member of `ISLAND_COMPONENT_TYPES`, BUT its SSR host only
 * emits `data-island="comments"` (the hydration marker) when BOTH `table` and
 * `recordId` resolve at SSR time (see social-components.tsx). So the schema
 * binds the component to a real table + record id.
 *
 * ## Which element carries the frame — and why these tests refuse to say
 *
 * `island-client.tsx` mounts the island via `createRoot(host)`, so React
 * renders the island's own `<section data-component="comments">` as a child
 * INSIDE the SSR host `<section data-island="comments" data-component="comments">`.
 * TWO elements therefore claim to be the thread, and either one COULD draw the
 * frame.
 *
 * If BOTH drew it, a hydrated thread would show two nested identical borders, and a test that only
 * looked at the inner one would not see it. So these tests assert the styling contract on
 * *whichever* element carries the frame (the frame is free to live on either side of the
 * boundary), and separately assert that exactly ONE element carries it.
 *
 * The frame lives on the SSR host, which is the right way round: the host is what exists before
 * hydration, so it is what must be styled on first paint, and the island must not re-draw a box it
 * is being mounted into.
 *
 * ## What the one-frame measurement does NOT see
 *
 * A "frame" here is a border on all FOUR sides, measured only over the elements
 * that claim to BE the thread (`section[data-component="comments"]`). Single-edge
 * rules are therefore invisible to it by design — the sort bar's `border-b`, a
 * comment row's `border-b` and the composer's `border-t` are the row layout
 * working correctly, not frames. A stray single-edge rule appearing on a thread
 * section is a different (and lesser) defect, and this guard would not catch it.
 */

/** The thread panel binds the card role. */
const CARD_TOKENS = ['--color-card', '--card'] as const
/** The thread frame binds the border role. */
const BORDER_TOKENS = ['--color-border', '--border'] as const

/** One measurement of the hydrated thread's frame, taken across BOTH render paths. */
type ThreadFrameReading = {
  /** Elements claiming to be the thread: the SSR host plus the hydrated island root. */
  readonly sectionCount: number
  /** How many of those draw a border on all four sides. The contract says exactly one. */
  readonly framedCount: number
  /** The outermost framed section, or `null` when none is framed. */
  readonly frame: Locator | null
  /** Its top border width in px (from the box), or 0 when none is framed. */
  readonly frameBorderTopWidth: number
}

/**
 * Builds a comments app schema bound to a table + record so the SSR host emits
 * the `data-island="comments"` hydration marker. `design` is spread in when
 * provided.
 */
function commentsAppSchema(design?: Record<string, unknown>) {
  return {
    name: 'island-theming-comments',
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
            props: { table: 'posts', recordId: 'rec-1', 'data-testid': 'sp-comments' },
          },
        ],
      },
    ],
  } as const
}

/**
 * Wait for the comments island to hydrate, then measure the thread frame across
 * EVERY element that claims to be the thread.
 *
 * Deliberately named `read*` and not `expect*`: it asserts nothing, so each
 * criterion keeps its assertions in its own test body where a reader can see
 * them (and where `check-progress`'s textual `expect` detector can see them too).
 *
 * Two gates before the measurement, because a reading taken off the un-hydrated
 * placeholder would be meaningless:
 *  1. `[data-island-ready]`, which `<IslandReadySignal>` sets from INSIDE the
 *     island's own tree — so its presence proves React mounted.
 *  2. the comment box, or the « Sign in to comment » link drawn in its place
 *     for a reader who may not write: both exist only in the island's tree (the
 *     server draws neither) — a positive affordance proving we are measuring
 *     the hydrated thread. The comment-thread island mounts behind `React.lazy` + Suspense,
 *     so this can lag the marker. (The thread has no sort control, APP-PAGES-COMMENTS-062.)
 *
 * The candidate set is the marker itself PLUS its descendant thread sections —
 * the marker is a candidate, not just a scope, because the frame legitimately
 * lives on it.
 */
async function readCommentsThreadFrame(page: Page): Promise<ThreadFrameReading> {
  await page
    .locator('[data-island="comments"][data-island-ready]')
    .first()
    .waitFor({ state: 'attached', timeout: 15_000 })
  await page
    .getByRole('textbox', { name: 'Write a comment' })
    .or(page.getByRole('link', { name: 'Sign in to comment' }))
    .first()
    .waitFor({ state: 'visible', timeout: 15_000 })

  const marker = page.locator('[data-island="comments"][data-island-ready]').first()
  const inner = marker.locator('section[data-component="comments"]')

  // The four border widths are read off the BOX, not a computed style: the
  // top and left edges are `clientTop`/`clientLeft`, the bottom and right ones
  // what the offset box holds beyond the client box and those two.
  const measured = await marker.evaluate((host) => {
    const sections = [host, ...host.querySelectorAll('section[data-component="comments"]')]
    return sections.map((el) => {
      const box = el as HTMLElement
      const isThread = el.matches('section[data-component="comments"]')
      const top = box.clientTop
      const left = box.clientLeft
      const bottom = box.offsetHeight - box.clientHeight - top
      const right = box.offsetWidth - box.clientWidth - left
      return { isThread, framed: isThread && [top, left, bottom, right].every((w) => w > 0), top }
    })
  })

  // Index 0 is the marker itself; index i > 0 is the (i - 1)th inner section.
  const candidates = measured
    .map((entry, index) => ({ ...entry, locator: index === 0 ? marker : inner.nth(index - 1) }))
    .filter((entry) => entry.isThread)
  const framed = candidates.filter((entry) => entry.framed)
  const first = framed[0]

  return {
    sectionCount: candidates.length,
    framedCount: framed.length,
    frame: first ? first.locator : null,
    frameBorderTopWidth: first ? first.top : 0,
  }
}

test.describe('US-THEMING-ISLANDS-SPECIALTY-COMMENTS: Comments Thread Theming Guarantees', () => {
  // ==========================================================================
  // CONTRACT 1 — ISLAND-DEFAULTS: zero-config renders a styled thread.
  // ==========================================================================

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-COMMENTS-010: zero-config comments thread renders a styled, non-transparent surface',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a record-bound comments component with NO design tokens set.
      await startServerWithSchema(commentsAppSchema())

      // WHEN: the page renders and the comment-thread island hydrates.
      await page.goto('/')
      const reading = await readCommentsThreadFrame(page)

      // THEN: some element in the thread draws the frame. Which one is not this
      // criterion's business (see the file header) — only that the surface
      // exists at all, which is the floor the next two assertions stand on.
      expect(reading.framedCount).toBeGreaterThan(0)

      // AND: that frame's ground paints the card role — the styled thread
      // panel, never nothing.
      await expectTokenBound(reading.frame!, 'background-color', CARD_TOKENS)

      // AND: its border has a non-zero width and paints the border role — the
      // styled-panel affordance.
      expect(reading.frameBorderTopWidth).toBeGreaterThan(0)
      await expectTokenBound(reading.frame!, 'border-top-color', BORDER_TOKENS)
    }
  )

  // ==========================================================================
  // CONTRACT 2 — ISLAND-RETHEME (Q2a): design.colors.border recolors the thread.
  // ==========================================================================

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-COMMENTS-011: design.colors.border recolors the comments thread border',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a record-bound comments component with a distinctive author
      // `border` token.
      await startServerWithSchema(commentsAppSchema({ colors: { border: '#dc2626' } }))

      // WHEN: the page renders and the comment-thread island hydrates.
      await page.goto('/')
      const reading = await readCommentsThreadFrame(page)

      // THEN: the author's token reached whichever element carries the frame
      // (`border-border` -> `--border`). The token has to survive the render
      // path that actually draws the box, so this criterion follows the frame
      // rather than naming an element.
      expect(reading.framedCount).toBeGreaterThan(0)
      await expectTokenValue(reading.frame!, BORDER_TOKENS, '#dc2626')
      await expectTokenBound(reading.frame!, 'border-top-color', BORDER_TOKENS)
    }
  )

  // ==========================================================================
  // CONTRACT 3 — ONE-FRAME (Q2b): the thread frame is drawn exactly once.
  // ==========================================================================

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-COMMENTS-012: a hydrated comments thread draws exactly one frame, not one per render path',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a record-bound comments component with NO design tokens set.
      await startServerWithSchema(commentsAppSchema())

      // WHEN: the page renders and the comment-thread island hydrates, so BOTH
      // the SSR host and the island's own root are in the document.
      await page.goto('/')
      const reading = await readCommentsThreadFrame(page)

      // THEN: both render paths really are represented in the measurement. This
      // is the positive control that makes the uniqueness assertion below mean
      // something: over a candidate set of one, `framedCount === 1` would hold
      // no matter how badly the boundary were drawn.
      expect(reading.sectionCount).toBeGreaterThan(1)

      // AND: exactly one of them draws the frame. Two nested identical borders is the card-in-card
      // the row layout exists to remove.
      expect(reading.framedCount).toBe(1)
    }
  )
})

// ============================================================================
// @regression — combined comments-thread theming workflow.
// Consolidates every @spec contract in this file as a test.step() section.
// ============================================================================

test.describe('US-THEMING-ISLANDS-SPECIALTY-COMMENTS: Comments Thread Theming Regression', () => {
  test(
    'APP-DESIGN-SYSTEM-COMPONENT-COMMENTS-THREAD-REGRESSION: zero-config and author-token comments thread surfaces stay styled, and stay singly framed',
    { tag: ['@regression', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      await test.step('APP-DESIGN-SYSTEM-COMPONENT-COMMENTS-010: zero-config comments thread renders a styled, non-transparent surface', async () => {
        await startServerWithSchema(commentsAppSchema())
        await page.goto('/')
        const reading = await readCommentsThreadFrame(page)
        expect(reading.framedCount).toBeGreaterThan(0)
        await expectTokenBound(reading.frame!, 'background-color', CARD_TOKENS)
        expect(reading.frameBorderTopWidth).toBeGreaterThan(0)
        await expectTokenBound(reading.frame!, 'border-top-color', BORDER_TOKENS)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-COMMENTS-012: a hydrated comments thread draws exactly one frame, not one per render path', async () => {
        // Same boot as the step above — measured again rather than reused, so the
        // uniqueness claim is read off a thread this step watched hydrate.
        const reading = await readCommentsThreadFrame(page)
        expect(reading.sectionCount).toBeGreaterThan(1)
        expect(reading.framedCount).toBe(1)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-COMMENTS-011: design.colors.border recolors the comments thread border', async () => {
        await startServerWithSchema(commentsAppSchema({ colors: { border: '#dc2626' } }))
        await page.goto('/')
        const reading = await readCommentsThreadFrame(page)
        expect(reading.framedCount).toBeGreaterThan(0)
        await expectTokenValue(reading.frame!, BORDER_TOKENS, '#dc2626')
        await expectTokenBound(reading.frame!, 'border-top-color', BORDER_TOKENS)
      })
    }
  )
})
