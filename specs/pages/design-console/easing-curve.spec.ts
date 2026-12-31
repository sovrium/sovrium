/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { DEFAULT_SCALE_VALUES } from '@/domain/models/app/design/default-design.generated'
import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for plotting an easing token: `swatch` with `variant: curve`
 *
 * User Story: US-PAGES-DESIGN-CONSOLE-EASING-CURVE
 *
 * Source: src/domain/models/app/pages/components/component-types/display/swatch.ts,
 *         src/domain/models/app/design/design-console-component-validation.ts
 *
 * ─── MOTION IS THE ONE FAMILY A CONSOLE DESCRIBES AND NEVER SHOWS ──────────
 *
 * A duration is a number and reads fine as one. A curve is a shape and does
 * not: `cubic-bezier(0.3, 0, 0.1, 1.1)` and `cubic-bezier(0.4, 0, 1, 1)` are
 * four digits apart on the page and opposite in the hand, and nobody has ever
 * chosen between them by reading them. So every criterion below asserts
 * something about the DRAWING, and the one that matters asserts the drawing is
 * derived from the declared curve rather than picked from a set of hand-drawn
 * paths that happen to match today's tokens.
 *
 * ─── THE EXPECTED RATIOS ARE READ OFF THE PLATFORM, NOT TYPED IN ───────────
 *
 * `-010` compares each drawing against the curve the engine actually ships. A
 * hardcoded expectation would go stale the day the default design is retuned,
 * and — worse — would still pass against a renderer that had stopped reading
 * the config at all, because both sides would be frozen together.
 */

/** The four curves every Sovrium app moves on, declared or not. */
const INHERITED_CURVES: readonly (readonly [string, string])[] = Object.entries(
  DEFAULT_SCALE_VALUES
)
  .filter(([key]) => key.startsWith('ease-'))
  .map(([key, value]) => [key.slice('ease-'.length), value] as const)

/**
 * The four control-point ratios of a `cubic-bezier(x1, y1, x2, y2)` value.
 *
 * Returns `undefined` for anything that is not a four-argument cubic-bezier, so
 * a caller asserting on the result fails loudly rather than comparing
 * `undefined` to `undefined`.
 */
const bezierControlPoints = (value: string): readonly number[] | undefined => {
  const match = value.match(/cubic-bezier\(([^)]+)\)/)
  if (match === null) return undefined
  const parts = (match[1] ?? '').split(',').map((part) => Number(part.trim()))
  return parts.length === 4 && parts.every((part) => Number.isFinite(part)) ? parts : undefined
}

/**
 * The control-point ratios an SVG cubic path ENCODES, recovered from its own
 * endpoints.
 *
 * Asserting the literal `d` would pin whatever plot box the renderer chose, so
 * an implementation drawing the same curve at a different size would be correct
 * and would fail. Normalising each control point against the path's OWN start
 * and end recovers the bezier's four ratios from any linear plot: the assertion
 * survives a re-scale and still fails on a hardcoded or wrong curve.
 *
 * `M x0 y0 C c1x c1y, c2x c2y, x1 y1` — y is inverted because SVG grows
 * downward and an easing plot grows upward.
 */
const pathControlPoints = (d: string): readonly number[] | undefined => {
  const numbers = [...d.matchAll(/-?\d+(?:\.\d+)?/g)].map((match) => Number(match[0]))
  if (numbers.length < 8) return undefined
  const [x0, y0, c1x, c1y, c2x, c2y, x1, y1] = numbers as unknown as readonly number[]
  const spanX = (x1 ?? 0) - (x0 ?? 0)
  const spanY = (y0 ?? 0) - (y1 ?? 0)
  if (spanX === 0 || spanY === 0) return undefined
  return [
    ((c1x ?? 0) - (x0 ?? 0)) / spanX,
    ((y0 ?? 0) - (c1y ?? 0)) / spanY,
    ((c2x ?? 0) - (x0 ?? 0)) / spanX,
    ((y0 ?? 0) - (c2y ?? 0)) / spanY,
  ]
}

const buildApp = (components: readonly unknown[], design?: Record<string, unknown>) => ({
  name: 'design-console-easing-app',
  ...(design ? { design } : {}),
  pages: [
    {
      name: 'Motion',
      path: '/motion',
      meta: { lang: 'en-US', title: 'Motion', description: 'The curves this app moves on' },
      components,
    },
  ],
})

test.describe('US-PAGES-DESIGN-CONSOLE-EASING-CURVE: showing the curves an app moves on', () => {
  test(
    'APP-PAGES-DESIGN-PRIMITIVES-010: should draw each curve from its own control points, so four inherited curves draw four different shapes',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A page plotting all four curves the platform ships, on an app
      // that declares no motion of its own — so every path drawn has to have
      // come from the inherited table rather than from the config
      await startServerWithSchema(
        buildApp(
          INHERITED_CURVES.map(([name]) => ({
            type: 'swatch',
            variant: 'curve',
            token: name,
            label: name,
            props: { 'data-testid': `curve-${name}` },
          }))
        )
      )

      // WHEN: The page is opened
      await page.goto('/motion')

      // THEN — THE POSITIVE CONTROL: the platform ships more than one curve, so
      // the sweep below is not a loop over nothing. This is the classic way a
      // completeness assertion passes vacuously.
      expect(INHERITED_CURVES.length).toBeGreaterThan(1)

      // AND: Each plot draws a cubic path whose ratios ARE the declared curve's.
      //
      // Four hand-drawn paths would satisfy "a curve appeared" and would rot the
      // first time the default design was retuned — which is exactly the
      // transcription defect this component exists to remove. Recovering the
      // ratios from each path's own endpoints asserts derivation without pinning
      // the plot geometry.
      const drawnPaths: string[] = []
      for (const [name, value] of INHERITED_CURVES) {
        const declared = bezierControlPoints(value)
        expect(declared, `the platform's ${name} is not a four-argument cubic`).toBeDefined()

        const d = await page
          .locator(`[data-testid="curve-${name}"] path[d*="C"]`)
          .last()
          .getAttribute('d')
        expect(d, `the ${name} plot draws no cubic path`).not.toBeNull()
        drawnPaths.push(d ?? '')

        const drawn = pathControlPoints(d ?? '')
        expect(drawn, `the ${name} path is not readable as a cubic`).toBeDefined()
        for (const [index, ratio] of (declared ?? []).entries()) {
          expect(drawn?.[index], `${name} control point ${index}`).toBeCloseTo(ratio, 2)
        }
      }

      // AND: The four are DISTINCT drawings. The per-curve assertion above
      // would pass on a renderer that plotted one curve four times only if all
      // four curves were equal — they are not, and saying so here is what makes
      // "each draws itself" mean four shapes rather than four copies.
      expect(new Set(drawnPaths).size).toBe(INHERITED_CURVES.length)
    }
  )

  test(
    'APP-PAGES-DESIGN-PRIMITIVES-011: should print the resolved cubic-bezier only when it is asked for',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: An app declaring a curve of its own, plotted twice — once asking
      // for the value and once not
      const declared = 'cubic-bezier(0.05, 0.7, 0.1, 1)'
      await startServerWithSchema(
        buildApp(
          [
            {
              type: 'swatch',
              variant: 'curve',
              token: 'swoop',
              showValue: true,
              props: { 'data-testid': 'told' },
            },
            {
              type: 'swatch',
              variant: 'curve',
              token: 'swoop',
              props: { 'data-testid': 'silent' },
            },
          ],
          { motion: { easings: { swoop: declared } } }
        )
      )

      // WHEN: The page is opened
      await page.goto('/motion')

      // THEN: The one that asked prints the value the app declared — RESOLVED
      // from the token, which is the whole reason the component takes a name.
      // A plot printing back the token name would satisfy "something appeared".
      await expect(page.getByTestId('told')).toContainText(declared)

      // AND: The one that did not ask prints no value at all. Without this, a
      // renderer that always printed the value would pass the assertion above
      // and the flag would be inert.
      await expect(page.getByTestId('silent')).not.toContainText('cubic-bezier')

      // AND: Both still draw. The negative control above must not be satisfied
      // by a plot that rendered nothing.
      await expect(page.locator('[data-testid="silent"] path[d*="C"]')).toHaveCount(1)
    }
  )

  test(
    'APP-PAGES-DESIGN-PRIMITIVES-012: should refuse at BOOT a token that names no curve, and boot on one that does',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A config naming a curve the app cannot resolve
      // WHEN: The server is asked to start on it
      // THEN: It refuses, naming the token and what the author may write
      // instead. A render-time report was the alternative and is worse here:
      // the component's whole output is a drawing, so an unresolved token
      // leaves an empty box, and an empty box on a page of four curves reads as
      // "this one is linear" — a specific and wrong belief about how the app
      // moves.
      await expect(
        startServerWithSchema(buildApp([{ type: 'swatch', variant: 'curve', token: 'smoooth' }]))
      ).rejects.toThrow(/names no easing curve/)

      // AND: A cubic-bezier a browser would reject is refused too, for a
      // different reason — the app would move on its fallback while the page
      // drew the curve the author was told about.
      await expect(
        startServerWithSchema(
          buildApp([{ type: 'swatch', variant: 'curve', token: 'cubic-bezier(1.5, 0, 0.2, 1)' }])
        )
      ).rejects.toThrow(/four finite numbers/)

      // AND — THE POSITIVE CONTROL, deliberately narrowed to what the two
      // refusals claim: a config identical but for the token boots. Without it
      // both pass against a build that refuses every plotted curve, or one
      // whose boot fails for a reason of its own.
      await startServerWithSchema(
        buildApp([{ type: 'swatch', variant: 'curve', token: 'enter', showValue: true }])
      )

      // The two refused configs never reach this point, so a live server IS the
      // discriminating fact — and asking the health endpoint rather than the
      // page keeps the control clear of the renderer, which is `-010`'s claim.
      expect((await page.request.get('/api/health')).status()).toBe(200)
    }
  )
})

// ============================================================================
// REGRESSION TEST (@regression)
//
// Its own regression rather than a step inside the primitives one: that file's
// regression is a single page composing four components, and a motion page is a
// different page. Numbered `-REGRESSION-2` because the family already has a
// `-REGRESSION` and one ID may name only one test.
//
// ─── THE REFUSALS RUN FIRST, AND THAT IS NOT COSMETIC ───────────────────────
//
// `-012`'s refused configs need a boot that FAILS, which cannot share a server
// with the steps that need one running. They are refused before a process
// listens, so running them first leaves nothing behind.
// ============================================================================

test(
  'APP-PAGES-DESIGN-PRIMITIVES-REGRESSION-2: an author can show the curves their app moves on',
  { tag: ['@regression', '@domain:pages'] },
  async ({ page, startServerWithSchema }) => {
    const declared = 'cubic-bezier(0.05, 0.7, 0.1, 1)'

    await test.step('APP-PAGES-DESIGN-PRIMITIVES-012: Refuse a token that names no curve', async () => {
      await expect(
        startServerWithSchema(buildApp([{ type: 'swatch', variant: 'curve', token: 'smoooth' }]))
      ).rejects.toThrow(/names no easing curve/)
      await expect(
        startServerWithSchema(
          buildApp([{ type: 'swatch', variant: 'curve', token: 'cubic-bezier(1.5, 0, 0.2, 1)' }])
        )
      ).rejects.toThrow(/four finite numbers/)
    })

    await startServerWithSchema(
      buildApp(
        [
          ...INHERITED_CURVES.map(([name]) => ({
            type: 'swatch',
            variant: 'curve',
            token: name,
            label: name,
            props: { 'data-testid': `curve-${name}` },
          })),
          {
            type: 'swatch',
            variant: 'curve',
            token: 'swoop',
            showValue: true,
            props: { 'data-testid': 'told' },
          },
          { type: 'swatch', variant: 'curve', token: 'swoop', props: { 'data-testid': 'silent' } },
        ],
        { motion: { easings: { swoop: declared } } }
      )
    )
    await page.goto('/motion')

    await test.step('APP-PAGES-DESIGN-PRIMITIVES-010: Draw each inherited curve from its own control points', async () => {
      expect(INHERITED_CURVES.length).toBeGreaterThan(1)
      const drawnPaths: string[] = []
      for (const [name, value] of INHERITED_CURVES) {
        const declaredPoints = bezierControlPoints(value)
        expect(declaredPoints, `the platform's ${name} is not a four-argument cubic`).toBeDefined()
        const d = await page
          .locator(`[data-testid="curve-${name}"] path[d*="C"]`)
          .last()
          .getAttribute('d')
        expect(d, `the ${name} plot draws no cubic path`).not.toBeNull()
        drawnPaths.push(d ?? '')
        const drawn = pathControlPoints(d ?? '')
        for (const [index, ratio] of (declaredPoints ?? []).entries()) {
          expect(drawn?.[index], `${name} control point ${index}`).toBeCloseTo(ratio, 2)
        }
      }
      expect(new Set(drawnPaths).size).toBe(INHERITED_CURVES.length)
    })

    await test.step('APP-PAGES-DESIGN-PRIMITIVES-011: Print the resolved value only when asked', async () => {
      await expect(page.getByTestId('told')).toContainText(declared)
      await expect(page.getByTestId('silent')).not.toContainText('cubic-bezier')
      await expect(page.locator('[data-testid="silent"] path[d*="C"]')).toHaveCount(1)
    })
  }
)
