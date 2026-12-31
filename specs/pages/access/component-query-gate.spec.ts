/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for `visibility.query` — the URL-STATE gate.
 *
 * Source: src/domain/models/app/pages/components/visibility.ts (`VisibilitySchema.query`)
 * Source: src/domain/models/app/tables/condition-operators.ts (`QueryConditionSchema`)
 * Source: src/domain/models/app/pages/query-visibility-validation.ts
 *
 * ─── WHAT THE GATE ANSWERS ─────────────────────────────────────────────────
 *
 * A page ROUTES on the query string — `link.activeWhen` reads `$query.<name>` and marks the current
 * chip — and it SUBSTITUTES the value into any string. `visibility.query` decides whether a block
 * EXISTS for the current value: without it, a page drawing two tabs and marking the right one would
 * still render both bodies at once.
 *
 * The neighbouring predicates each read a different world and none reads this
 * one — `condition` reads `$user.*`, `record` reads the bound row, `capability`
 * and `declares` read the session and the host config.
 *
 * ─── EVERY CRITERION CONTRASTS TWO URLS AGAINST ONE CONFIG ─────────────────
 *
 * A single-URL assertion passes identically against a page that simply omitted
 * the other body, which is the whole thing this key exists to distinguish from.
 */

/** The two states of the one declared property, and a body for each. */
const CONFIG_BODY = 'config-body'
const EXAMPLE_BODY = 'example-body'

const twoStatePage = (gate: unknown, other: unknown) => ({
  name: 'query-gate-app',
  pages: [
    {
      name: 'brand',
      path: '/brand',
      meta: { lang: 'en-US', title: 'Brand', description: 'Two states of one panel' },
      query: { mark: { default: 'config', enum: ['config', 'example'] } },
      components: [
        {
          type: 'container',
          element: 'section',
          props: { 'data-testid': 'panel' },
          children: [
            {
              type: 'container',
              element: 'div',
              props: { 'data-testid': CONFIG_BODY },
              visibility: { query: gate },
              children: [{ type: 'text', content: 'Your config' }],
            },
            {
              type: 'container',
              element: 'div',
              props: { 'data-testid': EXAMPLE_BODY },
              visibility: { query: other },
              children: [{ type: 'text', content: 'Worked example' }],
            },
          ],
        },
      ],
    },
  ],
})

/** The shape every criterion below boots: one body per declared value. */
const brandPage = () =>
  twoStatePage({ name: 'mark', eq: 'config' }, { name: 'mark', eq: 'example' })

test.describe('US-PAGES-ACCESS-COMPONENT-QUERY-GATE: Component query gate', () => {
  test(
    'APP-PAGES-QUERY-GATE-001: should render one body per declared value, and the other under the other URL',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: One page, two bodies, each gated on its own value of `mark`
      await startServerWithSchema(brandPage())

      // WHEN: The page is opened with no query string — `mark` resolves to its
      // declared default
      await page.goto('/brand')

      // THEN: The default's body is there and the other is NOT.
      //
      // Both halves are the criterion. The first alone passes against a page
      // that renders everything; the second alone passes against one that
      // renders nothing.
      await expect(page.getByTestId(CONFIG_BODY)).toBeVisible()
      await expect(page.getByTestId(EXAMPLE_BODY)).toHaveCount(0)

      // WHEN: The SAME page is opened at the other value
      await page.goto('/brand?mark=example')

      // THEN: The bodies swap. One config, two URLs, two answers — which is what
      // no arrangement of the existing predicates could express.
      await expect(page.getByTestId(EXAMPLE_BODY)).toBeVisible()
      await expect(page.getByTestId(CONFIG_BODY)).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-QUERY-GATE-002: should EXCLUDE the unselected body from the HTML, never hide it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: The same two-state page
      await startServerWithSchema(brandPage())

      // WHEN: One state is requested and the SOURCE is read, rather than the
      // rendered box
      const html = await (await page.request.get('/brand?mark=example')).text()

      // THEN: The unselected body is absent from the bytes.
      //
      // `toHaveCount(0)` in `-001` is satisfied by `display: none`, which is how
      // `when` and `roles` work — so without this criterion the gate could ship
      // as a CSS hide and every assertion above would still pass. A hidden body
      // is found by find-in-page, read aloud by nothing that respects the CSS,
      // and copied by a reader selecting the page: "only one of these is shown"
      // would be false to everything that reads HTML.
      expect(html).toContain(EXAMPLE_BODY)
      expect(html).not.toContain(CONFIG_BODY)

      // AND: the control in the same session — the other URL excludes the other
      // one, so the absence above is the gate rather than a body that was never
      // authored.
      const other = await (await page.request.get('/brand?mark=config')).text()
      expect(other).toContain(CONFIG_BODY)
      expect(other).not.toContain(EXAMPLE_BODY)
    }
  )

  test(
    'APP-PAGES-QUERY-GATE-003: should follow `page.query`’s clamp, so an unknown URL value renders the default’s body',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: The same page
      await startServerWithSchema(brandPage())

      // WHEN: A value outside the declared enum arrives — a stale bookmark, or
      // an attacker-supplied string
      const response = await page.request.get('/brand?mark=whatever')

      // THEN: 200, never 400 — `page.query` clamps rather than refusing, because
      // a query string is attacker-controlled and a stale link is not an error
      // condition
      expect(response.status()).toBe(200)

      // AND: the gate saw the CLAMPED value, so the default's body renders and
      // the page is never bodyless. A gate reading the raw URL value would match
      // neither branch and serve an empty panel — which is the failure this
      // criterion exists for, and it is invisible to a status check.
      await page.goto('/brand?mark=whatever')
      await expect(page.getByTestId(CONFIG_BODY)).toBeVisible()
      await expect(page.getByTestId(EXAMPLE_BODY)).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-QUERY-GATE-004: should gate a NESTED component, where `condition` reaches only the top level',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: The gated bodies sit INSIDE the panel that frames them — which is
      // how a tabbed surface is actually authored, and the shape the existing
      // `condition` filter cannot reach because it is deliberately flat
      await startServerWithSchema(brandPage())

      // WHEN: One state is requested
      await page.goto('/brand?mark=example')

      // THEN: The frame is still drawn — the gate removed a child, not the
      // subtree it lives in
      await expect(page.getByTestId('panel')).toBeVisible()

      // AND: the nested gate fired. A filter that only walked top-level components would leave BOTH
      // bodies here.
      await expect(page.getByTestId(EXAMPLE_BODY)).toBeVisible()
      await expect(page.getByTestId(CONFIG_BODY)).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-QUERY-GATE-005: should refuse at BOOT a gate that could never match',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: The same two-state page, with ONE of its two gates spoiled in a
      // different way each time
      //
      // A dead query gate is invisible at runtime: the component renders under
      // no URL while the page still looks complete, because the other branch
      // renders. Nothing observable separates "never matches" from "this state
      // is rare", so the refusal has to happen at decode or not at all.

      // WHEN: A value the property's enum does not carry. `page.query` clamps an
      // unknown URL value to the default, so this comparison can never hold.
      await expect(
        startServerWithSchema(
          twoStatePage({ name: 'mark', eq: 'config' }, { name: 'mark', eq: 'exampl' })
        )
      ).rejects.toThrow(/can never hold/)

      // THEN: Each is a boot error naming the offender — asserted per case
      // above, so a failure says WHICH refusal stopped working.

      // WHEN: A property `page.query` does not declare — the value is never resolved
      await expect(
        startServerWithSchema(
          twoStatePage({ name: 'mark', eq: 'config' }, { name: 'marc', eq: 'example' })
        )
      ).rejects.toThrow(/does not declare/)

      // WHEN: A numeric comparison over a declared list of STRINGS
      await expect(
        startServerWithSchema(
          twoStatePage({ name: 'mark', eq: 'config' }, { name: 'mark', gt: 'config' })
        )
      ).rejects.toThrow(/numeric operator/)

      // AND — THE POSITIVE CONTROL, narrowed to what the three refusals claim: a
      // config identical but for the gate boots. Without it every assertion
      // above passes against a build that refuses every page, or one whose boot
      // fails for a reason of its own.
      await startServerWithSchema(brandPage())
      expect((await page.request.get('/api/health')).status()).toBe(200)
    }
  )
})

// ============================================================================
// REGRESSION TEST (@regression)
// ONE optimized test verifying the URL-state gate works end to end.
// Generated from 5 @spec tests — covers: one body per value, exclusion rather
// than hiding, the clamp, nesting, and the boot-time refusals.
// ============================================================================

test(
  'APP-PAGES-QUERY-GATE-REGRESSION: one page shows two different bodies under two URLs',
  { tag: ['@regression', '@domain:pages'] },
  async ({ page, startServerWithSchema }) => {
    await test.step('Setup: one panel, one gated body per declared value', async () => {
      await startServerWithSchema(brandPage())
    })

    await test.step('APP-PAGES-QUERY-GATE-001: the default value renders its own body and not the other', async () => {
      await page.goto('/brand')
      await expect(page.getByTestId(CONFIG_BODY)).toBeVisible()
      await expect(page.getByTestId(EXAMPLE_BODY)).toHaveCount(0)
    })

    await test.step('APP-PAGES-QUERY-GATE-004: the other URL swaps them, and the frame survives', async () => {
      await page.goto('/brand?mark=example')
      await expect(page.getByTestId('panel')).toBeVisible()
      await expect(page.getByTestId(EXAMPLE_BODY)).toBeVisible()
      await expect(page.getByTestId(CONFIG_BODY)).toHaveCount(0)
    })

    await test.step('APP-PAGES-QUERY-GATE-002: the unselected body is absent from the bytes', async () => {
      const html = await (await page.request.get('/brand?mark=example')).text()
      expect(html).toContain(EXAMPLE_BODY)
      expect(html).not.toContain(CONFIG_BODY)
    })

    await test.step('APP-PAGES-QUERY-GATE-003: an unknown value clamps to the default rather than emptying the panel', async () => {
      expect((await page.request.get('/brand?mark=whatever')).status()).toBe(200)
      await page.goto('/brand?mark=whatever')
      await expect(page.getByTestId(CONFIG_BODY)).toBeVisible()
    })

    await test.step('APP-PAGES-QUERY-GATE-005: a gate that could never match is refused at boot', async () => {
      await expect(
        startServerWithSchema(
          twoStatePage({ name: 'mark', eq: 'config' }, { name: 'mark', eq: 'exampl' })
        )
      ).rejects.toThrow(/can never hold/)
      // Re-boot: a valid config must still boot after the refusal
      await startServerWithSchema(brandPage())
      expect((await page.request.get('/api/health')).status()).toBe(200)
    })
  }
)
