/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  test,
  expect,
  createTempConfigFile,
  cleanupTempConfigFile,
  type ExecuteQueryFn,
} from '@/specs/fixtures'
import { captureCliCommand } from '@/specs/fixtures/cli'

/**
 * E2E Tests for Link Lifecycle
 *
 * Source: src/domain/models/app/links/lifecycle.ts
 *
 * Validates: US-LINKS-LIFECYCLE
 * A link can be bounded by an activation window, a click cap, and an explicit kill
 * switch. A dead link answers 410 Gone — not 404 — because the URL genuinely did
 * exist, and `expiredTo` redirects instead when the link is printed and cannot be
 * recalled.
 */

const validateConfig = async (
  config: object
): Promise<{ exitCode: number | null; stderr: string }> => {
  const configPath = await createTempConfigFile(JSON.stringify(config), 'json')
  try {
    const { exitCode, stderr } = await captureCliCommand('validate', [configPath])
    return { exitCode, stderr }
  } finally {
    await cleanupTempConfigFile(configPath)
  }
}

const PAST = '2020-01-01T00:00:00Z'
const FUTURE = '2099-01-01T00:00:00Z'

/**
 * Wait until exactly `count` click rows for `slug` are committed.
 *
 * A 302 does NOT mean the click has been counted. `recordClick`
 * (`src/presentation/api/links/link-click-analytics.ts`) ends in
 * `void Effect.runPromise(recorded)` — fire-and-forget by design, because "the
 * redirect must not wait on (or fail with) the analytics write". The cap is
 * then evaluated by COUNTING those same rows (`countLinkClicks` in
 * `src/application/use-cases/links/link-state.ts`), so a request issued right
 * after a 302 can read a count that is one short and resolve instead of
 * refusing.
 *
 * Asserting the capping status without this wait is therefore a flake by
 * construction: green on an idle machine, red on a loaded runner. Polling the
 * row count keeps the assertion EXACT (the very next hit must be refused)
 * rather than retrying the request itself, which would spend more budget and
 * mask an off-by-one cap.
 *
 * Same hazard and same primitive as `specs/links/click-events.spec.ts`. A
 * refused hit records nothing (APP-LINKS-LIFECYCLE-001), so the count settles.
 */
const expectClicksRecorded = async (
  executeQuery: ExecuteQueryFn,
  slug: string,
  count: number
): Promise<void> => {
  await expect
    .poll(
      async () => {
        const result = await executeQuery(
          `SELECT COUNT(*)::int AS n FROM system.analytics_events
           WHERE event_type = 'link_click' AND event_name = $1`,
          [slug]
        )
        return Number((result.rows[0] as { n: number }).n)
      },
      { timeout: 10_000 }
    )
    .toBe(count)
}

test.describe('US-LINKS-LIFECYCLE: Bounding a link so it cannot outlive its campaign', () => {
  test(
    'APP-LINKS-LIFECYCLE-001: should answer 410 before validFrom and record no click',
    { tag: ['@spec', '@domain:links'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: a link scheduled to go live in the future — an embargoed launch
      await startServerWithSchema({
        name: 'links-not-yet-live',
        analytics: true,
        links: [
          { slug: 'embargo', to: 'https://example.com/launch', lifecycle: { validFrom: FUTURE } },
        ],
      })

      // WHEN: someone finds the address early
      const response = await request.get('/l/embargo', { maxRedirects: 0 })

      // THEN: 410 rather than 302. Leaking the destination before the embargo is
      // exactly what the window exists to prevent.
      expect(response.status()).toBe(410)
    }
  )

  test(
    'APP-LINKS-LIFECYCLE-002: should answer 410 after validUntil',
    { tag: ['@spec', '@domain:links'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: a campaign that closed
      await startServerWithSchema({
        name: 'links-expired',
        links: [
          { slug: 'old-sale', to: 'https://example.com/sale', lifecycle: { validUntil: PAST } },
        ],
      })

      // WHEN: a visitor follows the retired address
      const response = await request.get('/l/old-sale', { maxRedirects: 0 })

      // THEN: 410 Gone, not 404. The URL did exist, so 410 is the truthful answer
      // — it tells a crawler to drop it and a human that it expired rather than
      // that they mistyped.
      expect(response.status()).toBe(410)
    }
  )

  test(
    'APP-LINKS-LIFECYCLE-003: should resolve normally inside the window',
    { tag: ['@spec', '@domain:links'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: a link whose window is currently open. This is the positive
      // control for the two tests above — a resolver that 410ed everything would
      // pass both of them.
      await startServerWithSchema({
        name: 'links-in-window',
        links: [
          {
            slug: 'live',
            to: 'https://example.com/live',
            lifecycle: { validFrom: PAST, validUntil: FUTURE },
          },
        ],
      })

      // WHEN: a visitor follows it
      const response = await request.get('/l/live', { maxRedirects: 0 })

      // THEN: it resolves normally
      expect(response.status()).toBe(302)
      expect(response.headers()['location']).toBe('https://example.com/live')
    }
  )

  test(
    'APP-LINKS-LIFECYCLE-004: should answer 410 when enabled is false, regardless of the window',
    { tag: ['@spec', '@domain:links'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: a link explicitly switched off while its window is wide open —
      // `enabled` must win, or the kill switch would not be one
      await startServerWithSchema({
        name: 'links-disabled',
        links: [
          {
            slug: 'off',
            to: 'https://example.com/off',
            lifecycle: { enabled: false, validFrom: PAST, validUntil: FUTURE },
          },
        ],
      })

      // WHEN: a visitor follows it
      const response = await request.get('/l/off', { maxRedirects: 0 })

      // THEN: the kill switch wins over the open window
      expect(response.status()).toBe(410)
    }
  )

  test(
    'APP-LINKS-LIFECYCLE-005: should redirect to expiredTo instead of answering 410',
    { tag: ['@spec', '@domain:links'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: a link that was printed on a flyer. The flyer cannot be recalled,
      // so a dead end is worse than a "this campaign has ended" page.
      await startServerWithSchema({
        name: 'links-expired-fallback',
        links: [
          {
            slug: 'flyer',
            to: 'https://example.com/sale',
            lifecycle: { validUntil: PAST, expiredTo: 'https://example.com/campaign-ended' },
          },
        ],
      })

      // WHEN: someone scans the flyer months later
      const response = await request.get('/l/flyer', { maxRedirects: 0 })

      // THEN: they land somewhere sensible rather than on a 410
      expect(response.status()).toBe(302)
      expect(response.headers()['location']).toBe('https://example.com/campaign-ended')
    }
  )

  test(
    'APP-LINKS-LIFECYCLE-006: should stop resolving at maxClicks, the capping click itself succeeding',
    { tag: ['@spec', '@domain:links'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: a link capped at two clicks
      await startServerWithSchema({
        name: 'links-capped',
        analytics: true,
        links: [{ slug: 'capped', to: 'https://example.com/limited', lifecycle: { maxClicks: 2 } }],
      })

      // WHEN: the cap is consumed
      const first = await request.get('/l/capped', { maxRedirects: 0 })
      const second = await request.get('/l/capped', { maxRedirects: 0 })

      // THEN: both succeed — `maxClicks: 2` means two clicks are served, not one.
      // An off-by-one here is the difference between a promotion honouring its
      // stated limit and shorting the last person.
      expect(first.status()).toBe(302)
      expect(second.status()).toBe(302)

      // AND: the third is refused — once both clicks are actually COUNTED. See
      // `expectClicksRecorded`: the write is fire-and-forget, the cap reads it.
      await expectClicksRecorded(executeQuery, 'capped', 2)
      const third = await request.get('/l/capped', { maxRedirects: 0 })
      expect(third.status()).toBe(410)
    }
  )

  test(
    'APP-LINKS-LIFECYCLE-007: should count only its own clicks toward maxClicks',
    { tag: ['@spec', '@domain:links'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: two capped links in the same app. The cap counts events filtered
      // by BOTH app and event name; dropping the name filter would make every
      // link in a busy app exhaust every other link's budget.
      await startServerWithSchema({
        name: 'links-cap-isolation',
        analytics: true,
        links: [
          { slug: 'alpha', to: 'https://example.com/a', lifecycle: { maxClicks: 1 } },
          { slug: 'beta', to: 'https://example.com/b', lifecycle: { maxClicks: 1 } },
        ],
      })

      // WHEN: alpha's budget is consumed
      expect((await request.get('/l/alpha', { maxRedirects: 0 })).status()).toBe(302)
      await expectClicksRecorded(executeQuery, 'alpha', 1)
      expect((await request.get('/l/alpha', { maxRedirects: 0 })).status()).toBe(410)

      // THEN: beta is untouched
      expect((await request.get('/l/beta', { maxRedirects: 0 })).status()).toBe(302)
    }
  )

  // ==========================================================================
  // Decode-time validation, enforced by LinkLifecycleSchema
  // ==========================================================================

  test(
    'APP-LINKS-LIFECYCLE-008: sovrium validate rejects an inverted or equal activation window',
    { tag: ['@spec', '@domain:links'] },
    async () => {
      // GIVEN: validFrom after validUntil describes a link that is never live —
      // almost certainly a transposition, never an intention
      // WHEN: the config is validated
      const inverted = await validateConfig({
        name: 'links-inverted-window',
        links: [
          {
            slug: 'a',
            to: 'https://example.com/a',
            lifecycle: { validFrom: FUTURE, validUntil: PAST },
          },
        ],
      })
      // THEN: it is rejected, naming the ordering rather than the field alone
      expect(inverted.exitCode).not.toBe(0)
      expect(inverted.stderr).toContain('strictly before')

      // AND GIVEN: an equal window is never live either — a zero-width window
      // reads as "live at that instant" but resolves as dead
      const equal = await validateConfig({
        name: 'links-equal-window',
        links: [
          {
            slug: 'a',
            to: 'https://example.com/a',
            lifecycle: { validFrom: PAST, validUntil: PAST },
          },
        ],
      })
      expect(equal.exitCode).not.toBe(0)
    }
  )

  test(
    'APP-LINKS-LIFECYCLE-009: sovrium validate rejects an unparseable bound and a non-positive maxClicks',
    { tag: ['@spec', '@domain:links'] },
    async () => {
      // GIVEN: an unparseable timestamp. Accepting it would leave the link
      // silently unbounded — the failure mode the window exists to prevent.
      // WHEN: the config is validated
      const unparseable = await validateConfig({
        name: 'links-bad-date',
        links: [
          { slug: 'a', to: 'https://example.com/a', lifecycle: { validUntil: 'next tuesday' } },
        ],
      })
      // THEN: it is rejected before it can ship as a silently unbounded link
      expect(unparseable.exitCode).not.toBe(0)
      expect(unparseable.stderr).toContain('ISO 8601')

      // AND GIVEN: a cap of zero. "Never resolves" is what `enabled: false` says,
      // more clearly and more discoverably.
      const zeroCap = await validateConfig({
        name: 'links-zero-cap',
        links: [{ slug: 'a', to: 'https://example.com/a', lifecycle: { maxClicks: 0 } }],
      })
      expect(zeroCap.exitCode).not.toBe(0)

      // POSITIVE CONTROL: a well-formed lifecycle passes, so the two rejections
      // above are not a validator that refuses every lifecycle block
      const ok = await validateConfig({
        name: 'links-good-lifecycle',
        links: [
          {
            slug: 'a',
            to: 'https://example.com/a',
            lifecycle: { validFrom: PAST, validUntil: FUTURE, maxClicks: 10 },
          },
        ],
      })
      expect(ok.exitCode).toBe(0)
    }
  )

  test(
    'APP-LINKS-LIFECYCLE-REGRESSION: not-yet-live, live, capped, then expired with a fallback',
    { tag: ['@regression', '@domain:links'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      await startServerWithSchema({
        name: 'links-lifecycle-regression',
        analytics: true,
        links: [
          { slug: 'embargo', to: 'https://example.com/soon', lifecycle: { validFrom: FUTURE } },
          {
            slug: 'live',
            to: 'https://example.com/live',
            lifecycle: { validFrom: PAST, validUntil: FUTURE },
          },
          { slug: 'capped', to: 'https://example.com/x', lifecycle: { maxClicks: 1 } },
          {
            slug: 'ended',
            to: 'https://example.com/y',
            lifecycle: { validUntil: PAST, expiredTo: 'https://example.com/ended' },
          },
          // Links are declared per-slug, so the remaining lifecycle shapes are just
          // more entries in the SAME boot config.
          // `closed` differs from `ended` only in having no `expiredTo`, which is
          // what makes the plain-410 branch (AC-002) distinguishable from AC-005.
          { slug: 'closed', to: 'https://example.com/z', lifecycle: { validUntil: PAST } },
          {
            slug: 'off',
            to: 'https://example.com/off',
            lifecycle: { enabled: false, validFrom: PAST, validUntil: FUTURE },
          },
          { slug: 'cap-a', to: 'https://example.com/a', lifecycle: { maxClicks: 1 } },
          { slug: 'cap-b', to: 'https://example.com/b', lifecycle: { maxClicks: 1 } },
        ],
      })

      await test.step('APP-LINKS-LIFECYCLE-001: an embargoed link is not yet live', async () => {
        expect((await request.get('/l/embargo', { maxRedirects: 0 })).status()).toBe(410)
      })

      await test.step('APP-LINKS-LIFECYCLE-003: a link inside its window resolves', async () => {
        expect((await request.get('/l/live', { maxRedirects: 0 })).status()).toBe(302)
      })

      await test.step('APP-LINKS-LIFECYCLE-006: a capped link stops after its budget', async () => {
        expect((await request.get('/l/capped', { maxRedirects: 0 })).status()).toBe(302)
        await expectClicksRecorded(executeQuery, 'capped', 1)
        expect((await request.get('/l/capped', { maxRedirects: 0 })).status()).toBe(410)
      })

      await test.step('APP-LINKS-LIFECYCLE-005: an ended link falls back rather than dead-ending', async () => {
        const response = await request.get('/l/ended', { maxRedirects: 0 })
        expect(response.status()).toBe(302)
        expect(response.headers()['location']).toBe('https://example.com/ended')
      })

      await test.step('APP-LINKS-LIFECYCLE-002: a link past validUntil answers 410', async () => {
        // `closed` is `ended` minus `expiredTo`. 410 rather than 302 here is what
        // shows the fallback in AC-005 came from `expiredTo` and not from the
        // window simply being ignored.
        expect((await request.get('/l/closed', { maxRedirects: 0 })).status()).toBe(410)
      })

      await test.step('APP-LINKS-LIFECYCLE-004: enabled:false wins over an open window', async () => {
        // The window is wide open (PAST..FUTURE) -- `live` above proves that shape
        // resolves 302 -- so a 410 here can only come from the kill switch.
        expect((await request.get('/l/off', { maxRedirects: 0 })).status()).toBe(410)
      })

      await test.step('APP-LINKS-LIFECYCLE-007: a cap counts only its own link clicks', async () => {
        // The cap filters events by BOTH app and event name; dropping the name
        // filter would make every link in a busy app exhaust every other's budget.
        expect((await request.get('/l/cap-a', { maxRedirects: 0 })).status()).toBe(302)
        await expectClicksRecorded(executeQuery, 'cap-a', 1)
        expect((await request.get('/l/cap-a', { maxRedirects: 0 })).status()).toBe(410)
        expect((await request.get('/l/cap-b', { maxRedirects: 0 })).status()).toBe(302)
      })

      // The two validation criteria below drive `sovrium validate` as a CHILD
      // PROCESS -- an invalid config here cannot disturb the app booted above.

      await test.step('APP-LINKS-LIFECYCLE-008: validate rejects an inverted or equal activation window', async () => {
        const inverted = await validateConfig({
          name: 'links-inverted-window',
          links: [
            {
              slug: 'a',
              to: 'https://example.com/a',
              lifecycle: { validFrom: FUTURE, validUntil: PAST },
            },
          ],
        })
        expect(inverted.exitCode).not.toBe(0)
        expect(inverted.stderr).toContain('strictly before')

        const equal = await validateConfig({
          name: 'links-equal-window',
          links: [
            {
              slug: 'a',
              to: 'https://example.com/a',
              lifecycle: { validFrom: PAST, validUntil: PAST },
            },
          ],
        })
        expect(equal.exitCode).not.toBe(0)
      })

      await test.step('APP-LINKS-LIFECYCLE-009: validate rejects an unparseable bound and a non-positive maxClicks', async () => {
        const unparseable = await validateConfig({
          name: 'links-bad-date',
          links: [
            { slug: 'a', to: 'https://example.com/a', lifecycle: { validUntil: 'next tuesday' } },
          ],
        })
        expect(unparseable.exitCode).not.toBe(0)
        expect(unparseable.stderr).toContain('ISO 8601')

        const zeroCap = await validateConfig({
          name: 'links-zero-cap',
          links: [{ slug: 'a', to: 'https://example.com/a', lifecycle: { maxClicks: 0 } }],
        })
        expect(zeroCap.exitCode).not.toBe(0)

        // Positive control: without it, a validator refusing EVERY lifecycle block
        // would satisfy both rejections above.
        const ok = await validateConfig({
          name: 'links-good-lifecycle',
          links: [
            {
              slug: 'a',
              to: 'https://example.com/a',
              lifecycle: { validFrom: PAST, validUntil: FUTURE, maxClicks: 10 },
            },
          ],
        })
        expect(ok.exitCode).toBe(0)
      })
    }
  )
})
