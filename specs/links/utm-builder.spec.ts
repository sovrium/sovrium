/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, createTempConfigFile, cleanupTempConfigFile } from '@/specs/fixtures'
import { captureCliCommand } from '@/specs/fixtures/cli'

/**
 * E2E Tests for Link Campaign Parameters
 *
 * Source: src/domain/models/app/links/utm.ts
 *
 * Validates: US-LINKS-UTM-BUILDER
 * Per-link `utm_*` parameters are appended to the destination at redirect time and
 * recorded on the click event, so link clicks group alongside page views in the
 * campaign report that already exists.
 */

const UTM = { source: 'linkedin', medium: 'social', campaign: 'q3-launch' } as const

/**
 * Every analytics READER requires an explicit window: `API-ERRORS-005` pins a
 * canonical 400 for a call without `from`/`to`, so omitting them here would not
 * be a laxer test — it would contradict a shipped one.
 */
const WINDOW = `from=${new Date(Date.now() - 86_400_000).toISOString()}&to=${new Date(Date.now() + 86_400_000).toISOString()}`

test.describe('US-LINKS-UTM-BUILDER: Campaign parameters declared once, on the link', () => {
  test(
    'APP-LINKS-UTM-BUILDER-001: should append declared parameters to a destination with no query string',
    { tag: ['@spec', '@domain:links'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: a link tagged for one channel
      await startServerWithSchema({
        name: 'links-utm-append',
        links: [{ slug: 'li', to: 'https://example.com/pricing', utm: UTM }],
      })

      // WHEN: a visitor follows it
      const location = (await request.get('/l/li', { maxRedirects: 0 })).headers()['location'] ?? ''

      // THEN: the campaign travels with them, without anyone having had to paste
      // a long tagged URL into a social post
      const url = new URL(location)
      expect(url.searchParams.get('utm_source')).toBe('linkedin')
      expect(url.searchParams.get('utm_medium')).toBe('social')
      expect(url.searchParams.get('utm_campaign')).toBe('q3-launch')
    }
  )

  test(
    'APP-LINKS-UTM-BUILDER-002: should merge into a destination that already carries a query string',
    { tag: ['@spec', '@domain:links'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: a destination with its own parameters that must survive
      await startServerWithSchema({
        name: 'links-utm-merge',
        links: [{ slug: 'li', to: 'https://example.com/pricing?plan=team&ref=docs', utm: UTM }],
      })

      // WHEN: a visitor follows the link
      const location = (await request.get('/l/li', { maxRedirects: 0 })).headers()['location'] ?? ''
      const url = new URL(location)

      // THEN: the destination's own parameters are preserved, not replaced —
      // clobbering `plan=team` would silently change which page loads
      expect(url.searchParams.get('plan')).toBe('team')
      expect(url.searchParams.get('ref')).toBe('docs')
      expect(url.searchParams.get('utm_source')).toBe('linkedin')
    }
  )

  test(
    'APP-LINKS-UTM-BUILDER-003: should let a parameter the destination already sets win',
    { tag: ['@spec', '@domain:links'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: the destination names its own utm_source. Writing it INTO the
      // destination is the most explicit statement of intent available, so it
      // outranks the link-level default.
      await startServerWithSchema({
        name: 'links-utm-destination-wins',
        links: [{ slug: 'li', to: 'https://example.com/p?utm_source=partner', utm: UTM }],
      })

      // WHEN: a visitor follows the link
      const location = (await request.get('/l/li', { maxRedirects: 0 })).headers()['location'] ?? ''
      const url = new URL(location)
      // THEN: the contract above holds
      expect(url.searchParams.get('utm_source')).toBe('partner')
      // AND: the parameters it does NOT set still come from the link
      expect(url.searchParams.get('utm_medium')).toBe('social')
    }
  )

  test(
    'APP-LINKS-UTM-BUILDER-004: should let an incoming request parameter override the declared one but not the destination',
    { tag: ['@spec', '@domain:links'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: two links — one whose destination pins utm_source, one that does not
      await startServerWithSchema({
        name: 'links-utm-precedence',
        links: [
          { slug: 'open', to: 'https://example.com/p', utm: UTM },
          { slug: 'pinned', to: 'https://example.com/p?utm_source=partner', utm: UTM },
        ],
      })

      // WHEN: a per-share override is supplied on the short URL itself
      const openUrl = new URL(
        (await request.get('/l/open?utm_source=twitter', { maxRedirects: 0 })).headers()[
          'location'
        ] ?? ''
      )
      const pinnedUrl = new URL(
        (await request.get('/l/pinned?utm_source=twitter', { maxRedirects: 0 })).headers()[
          'location'
        ] ?? ''
      )

      // THEN: the full precedence holds — destination > request > declared
      expect(openUrl.searchParams.get('utm_source')).toBe('twitter')
      expect(pinnedUrl.searchParams.get('utm_source')).toBe('partner')
    }
  )

  test(
    'APP-LINKS-UTM-BUILDER-005: should record the MERGED values on the click event, not the declared ones',
    { tag: ['@spec', '@domain:links'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request }) => {
      // GIVEN: a link whose declared source is overridden per share
      await startServerWithSchema({
        name: 'links-utm-recorded',
        analytics: { profile: 'full' },
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        links: [{ slug: 'li', to: 'https://example.com/p', utm: UTM }],
      })
      // /api/analytics/events is admin-only — without a session the read below
      // returns no `events` array and the assertion throws instead of failing.
      await createAuthenticatedAdmin({
        email: 'admin@example.com',
        password: 'SecurePass123!',
        name: 'Admin User',
      })

      // WHEN: someone follows the overridden address
      await request.get('/l/li?utm_source=twitter', { maxRedirects: 0 })

      // THEN: the event records where the click ACTUALLY came from. Recording the
      // declared value instead would make the report describe the config rather
      // than the audience — the one thing analytics must never do.
      const events = await request.get('/api/analytics/events?event_type=link_click')
      const body = (await events.json()) as {
        events: ReadonlyArray<{ properties: { utmSource?: string } }>
      }
      expect(body.events[0]?.properties.utmSource).toBe('twitter')
    }
  )

  test(
    'APP-LINKS-UTM-BUILDER-006: should group link clicks alongside page views in the campaign report',
    { tag: ['@spec', '@domain:links'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request }) => {
      // GIVEN: an app with analytics and a campaign-tagged link. Click properties
      // deliberately reuse the page-view key names, which is the whole reason the
      // existing report can read them with no mapping layer.
      await startServerWithSchema({
        name: 'links-utm-report',
        analytics: { profile: 'full' },
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        links: [{ slug: 'li', to: 'https://example.com/p', utm: UTM }],
      })
      await createAuthenticatedAdmin({
        email: 'admin@example.com',
        password: 'SecurePass123!',
        name: 'Admin User',
      })

      await request.get('/l/li', { maxRedirects: 0 })

      // WHEN: the existing campaigns report is asked about link clicks
      const report = await request.get(`/api/analytics/campaigns?event_type=link_click&${WINDOW}`)

      // THEN: the campaign appears, computed by the reader that serves page views.
      // Polled because the click write is fire-and-forget — the redirect must not
      // wait on analytics, so a single read races the writer.
      expect(report.status()).toBe(200)
      await expect
        .poll(async () => {
          const polled = await request.get(
            `/api/analytics/campaigns?event_type=link_click&${WINDOW}`
          )
          return JSON.stringify(await polled.json())
        })
        .toContain('q3-launch')
    }
  )

  test(
    'APP-LINKS-UTM-BUILDER-007: sovrium validate rejects an empty utm block',
    { tag: ['@spec', '@domain:links'] },
    async () => {
      // GIVEN: `utm: {}` reads as "this link is tagged" and appends nothing.
      // Rejecting it means the author finds out at validate time rather than
      // discovering an untagged link in the campaign report weeks later.
      const configPath = await createTempConfigFile(
        JSON.stringify({
          name: 'links-empty-utm',
          links: [{ slug: 'a', to: 'https://example.com/a', utm: {} }],
        }),
        'json'
      )
      // WHEN: the config is validated
      try {
        // THEN: the contract above holds
        const { exitCode, stderr } = await captureCliCommand('validate', [configPath])
        expect(exitCode).not.toBe(0)
        expect(stderr).toContain('no parameters')
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'APP-LINKS-UTM-BUILDER-REGRESSION: two links, one destination, two channels separated in the report',
    { tag: ['@regression', '@domain:links'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request }) => {
      await startServerWithSchema({
        name: 'links-utm-regression',
        analytics: { profile: 'full' },
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        links: [
          {
            slug: 'li',
            to: 'https://example.com/pricing',
            utm: { source: 'linkedin', medium: 'social', campaign: 'q3-launch' },
          },
          {
            slug: 'nl',
            to: 'https://example.com/pricing',
            utm: { source: 'newsletter', medium: 'email', campaign: 'q3-launch' },
          },
          // Links are declared per-slug and carry no shared identity, so the
          // precedence variants below are just more entries in the SAME boot config.
          { slug: 'merge', to: 'https://example.com/pricing?plan=team&ref=docs', utm: UTM },
          { slug: 'pinned', to: 'https://example.com/p?utm_source=partner', utm: UTM },
          { slug: 'open', to: 'https://example.com/p', utm: UTM },
        ],
      })
      // The campaign reader is admin-only — the sibling @spec signs in, and this
      // regression must too or every read below returns UNAUTHORIZED.
      await createAuthenticatedAdmin({
        email: 'admin@example.com',
        password: 'SecurePass123!',
        name: 'Admin User',
      })

      await test.step('APP-LINKS-UTM-BUILDER-001: each link tags its own channel', async () => {
        const li = new URL(
          (await request.get('/l/li', { maxRedirects: 0 })).headers()['location'] ?? ''
        )
        const nl = new URL(
          (await request.get('/l/nl', { maxRedirects: 0 })).headers()['location'] ?? ''
        )
        expect(li.searchParams.get('utm_source')).toBe('linkedin')
        expect(nl.searchParams.get('utm_source')).toBe('newsletter')
      })

      await test.step('APP-LINKS-UTM-BUILDER-002: declared parameters merge into an existing query string', async () => {
        const url = new URL(
          (await request.get('/l/merge', { maxRedirects: 0 })).headers()['location'] ?? ''
        )
        // The destination's own parameters must survive -- clobbering `plan=team`
        // would silently change which page loads.
        expect(url.searchParams.get('plan')).toBe('team')
        expect(url.searchParams.get('ref')).toBe('docs')
        expect(url.searchParams.get('utm_source')).toBe('linkedin')
      })

      await test.step('APP-LINKS-UTM-BUILDER-003: a parameter the destination already sets wins', async () => {
        const url = new URL(
          (await request.get('/l/pinned', { maxRedirects: 0 })).headers()['location'] ?? ''
        )
        expect(url.searchParams.get('utm_source')).toBe('partner')
        // ...and the ones it does NOT set still come from the link.
        expect(url.searchParams.get('utm_medium')).toBe('social')
      })

      await test.step('APP-LINKS-UTM-BUILDER-004: a request parameter overrides the declared one but not the destination', async () => {
        const openUrl = new URL(
          (await request.get('/l/open?utm_source=twitter', { maxRedirects: 0 })).headers()[
            'location'
          ] ?? ''
        )
        const pinnedUrl = new URL(
          (await request.get('/l/pinned?utm_source=twitter', { maxRedirects: 0 })).headers()[
            'location'
          ] ?? ''
        )
        // Full precedence: destination > request > declared.
        expect(openUrl.searchParams.get('utm_source')).toBe('twitter')
        expect(pinnedUrl.searchParams.get('utm_source')).toBe('partner')
      })

      await test.step('APP-LINKS-UTM-BUILDER-005: the click event records the MERGED value, not the declared one', async () => {
        // `open` was just followed with `?utm_source=twitter`. Recording `linkedin`
        // instead would make the report describe the config rather than the audience.
        // Polled because the click write is fire-and-forget.
        await expect
          .poll(async () => {
            const events = await request.get('/api/analytics/events?event_type=link_click')
            const body = (await events.json()) as {
              events?: ReadonlyArray<{ properties?: { utmSource?: string } }>
            }
            return (body.events ?? []).map((e) => e.properties?.utmSource)
          })
          .toContain('twitter')
      })

      await test.step('APP-LINKS-UTM-BUILDER-006: one campaign, two sources, in the existing report', async () => {
        await expect
          .poll(async () => {
            const report = await request.get(
              `/api/analytics/campaigns?event_type=link_click&${WINDOW}`
            )
            return JSON.stringify(await report.json())
          })
          .toContain('linkedin')
        const report = await request.get(`/api/analytics/campaigns?event_type=link_click&${WINDOW}`)
        expect(JSON.stringify(await report.json())).toContain('newsletter')
      })

      await test.step('APP-LINKS-UTM-BUILDER-007: sovrium validate rejects an empty utm block', async () => {
        // Drives the CLI as a child process -- it never re-boots the app above.
        const configPath = await createTempConfigFile(
          JSON.stringify({
            name: 'links-empty-utm',
            links: [{ slug: 'a', to: 'https://example.com/a', utm: {} }],
          }),
          'json'
        )
        try {
          const { exitCode, stderr } = await captureCliCommand('validate', [configPath])
          expect(exitCode).not.toBe(0)
          expect(stderr).toContain('no parameters')
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      })
    }
  )
})
