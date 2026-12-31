/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, createTempConfigFile, cleanupTempConfigFile } from '@/specs/fixtures'
import { captureCliCommand } from '@/specs/fixtures/cli'

/**
 * E2E Tests for Link Organisation
 *
 * Source: src/domain/models/app/links/index.ts
 *
 * Validates: US-LINKS-ORGANISATION
 * Title, tags and notes are the operator's filing system for a link population too
 * large to hold in one person's head. None of it is public — a title is a console
 * label, and notes exist for whoever inherits the app.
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

test.describe('US-LINKS-ORGANISATION: Keeping a large link population navigable', () => {
  test(
    'APP-LINKS-ORGANISATION-001: should show a title in the admin console and never render it publicly',
    { tag: ['@spec', '@domain:links'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request }) => {
      // GIVEN: an authenticated app whose link carries an operator-facing title
      await startServerWithSchema({
        name: 'links-title',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        links: [
          {
            slug: 'q3',
            to: 'https://example.com/launch',
            title: 'Q3 launch — LinkedIn',
          },
        ],
      })
      await createAuthenticatedAdmin({
        email: 'admin@example.com',
        password: 'SecurePass123!',
        name: 'Admin User',
      })

      // WHEN: the operator lists links
      const catalog = await request.get('/api/admin/links')

      // THEN: the human title is there for them
      expect(JSON.stringify(await catalog.json())).toContain('Q3 launch')

      // AND: the public redirect leaks nothing — the title is internal metadata,
      // and a redirect body that echoed it would put operator notes in front of
      // every visitor
      const redirect = await request.get('/l/q3', { maxRedirects: 0 })
      expect(await redirect.text()).not.toContain('Q3 launch')
    }
  )

  test(
    'APP-LINKS-ORGANISATION-002: should keep notes operator-only',
    { tag: ['@spec', '@domain:links'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: notes carrying internal reasoning a visitor must never see
      await startServerWithSchema({
        name: 'links-notes',
        links: [
          {
            slug: 'q3',
            to: 'https://example.com/launch',
            notes: 'Retire once the Q4 page ships. Negotiated rate, do not share.',
          },
        ],
      })

      // WHEN: the public redirect is served
      const redirect = await request.get('/l/q3', { maxRedirects: 0 })

      // THEN: nothing on the public path echoes them
      expect(await redirect.text()).not.toContain('Negotiated rate')
    }
  )

  test(
    'APP-LINKS-ORGANISATION-003: should narrow the console to one tag group',
    { tag: ['@spec', '@domain:links'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request }) => {
      // GIVEN: two campaigns sharing an app
      await startServerWithSchema({
        name: 'links-tags',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        links: [
          { slug: 'q3-li', to: 'https://example.com/a', tags: ['q3-launch'] },
          { slug: 'q4-li', to: 'https://example.com/b', tags: ['q4-launch'] },
        ],
      })
      await createAuthenticatedAdmin({
        email: 'admin@example.com',
        password: 'SecurePass123!',
        name: 'Admin User',
      })

      // WHEN: the operator filters to one campaign
      const filtered = await request.get('/api/admin/links?tag=q3-launch')
      const text = JSON.stringify(await filtered.json())

      // THEN: only that campaign's links come back
      expect(text).toContain('q3-li')
      expect(text).not.toContain('q4-li')
    }
  )

  test(
    'APP-LINKS-ORGANISATION-004: should not let organisation metadata affect resolution',
    { tag: ['@spec', '@domain:links'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: two links identical except for their filing metadata. Filing is
      // for humans; if it changed behaviour it would be configuration wearing a
      // label's clothes.
      await startServerWithSchema({
        name: 'links-metadata-inert',
        links: [
          { slug: 'bare', to: 'https://example.com/same' },
          {
            slug: 'filed',
            to: 'https://example.com/same',
            title: 'Filed',
            tags: ['a', 'b'],
            notes: 'context',
          },
        ],
      })

      // WHEN: both are followed
      const bare = await request.get('/l/bare', { maxRedirects: 0 })
      const filed = await request.get('/l/filed', { maxRedirects: 0 })

      // THEN: they behave identically
      expect(filed.status()).toBe(bare.status())
      expect(filed.headers()['location']).toBe(bare.headers()['location'])
    }
  )

  // ==========================================================================
  // Decode-time validation
  // ==========================================================================

  test(
    'APP-LINKS-ORGANISATION-005: sovrium validate rejects an uppercase or malformed tag',
    { tag: ['@spec', '@domain:links'] },
    async () => {
      // GIVEN: `Q3-Launch` and `q3-launch` would become two groups each holding
      // half the campaign, which is worse than no grouping at all
      // WHEN: the config is validated
      const uppercase = await validateConfig({
        name: 'links-tag-case',
        links: [{ slug: 'a', to: 'https://example.com/a', tags: ['Q3-Launch'] }],
      })
      // THEN: it is rejected, so one campaign cannot fragment into two groups
      expect(uppercase.exitCode).not.toBe(0)
      expect(uppercase.stderr).toContain('lowercase')

      // AND GIVEN: a tag with whitespace would not survive a URL query filter
      const spaced = await validateConfig({
        name: 'links-tag-space',
        links: [{ slug: 'a', to: 'https://example.com/a', tags: ['q3 launch'] }],
      })
      expect(spaced.exitCode).not.toBe(0)

      // POSITIVE CONTROL: a well-formed tag passes
      const ok = await validateConfig({
        name: 'links-tag-ok',
        links: [{ slug: 'a', to: 'https://example.com/a', tags: ['q3-launch', 'social'] }],
      })
      expect(ok.exitCode).toBe(0)
    }
  )

  test(
    'APP-LINKS-ORGANISATION-006: sovrium validate rejects an empty title and more than twenty tags',
    { tag: ['@spec', '@domain:links'] },
    async () => {
      // GIVEN: an empty title would render as a blank row in the console — worse
      // than no title, because the slug fallback would be suppressed
      // WHEN: the config is validated
      const emptyTitle = await validateConfig({
        name: 'links-empty-title',
        links: [{ slug: 'a', to: 'https://example.com/a', title: '' }],
      })
      // THEN: it is rejected rather than rendering as a blank console row
      expect(emptyTitle.exitCode).not.toBe(0)

      // AND GIVEN: past a point, tags stop being a filing system and become noise
      const tooManyTags = await validateConfig({
        name: 'links-too-many-tags',
        links: [
          {
            slug: 'a',
            to: 'https://example.com/a',
            tags: Array.from({ length: 21 }, (_, i) => `tag-${String(i)}`),
          },
        ],
      })
      expect(tooManyTags.exitCode).not.toBe(0)
    }
  )

  test(
    'APP-LINKS-ORGANISATION-REGRESSION: file a campaign group, filter to it, confirm nothing leaks publicly',
    { tag: ['@regression', '@domain:links'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request }) => {
      await startServerWithSchema({
        name: 'links-organisation-regression',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        links: [
          // Same destination as `q3-li` below but with NO filing metadata -- the
          // comparison AC-004 needs. Links are declared per-slug, so this is just
          // one more entry in the SAME boot config.
          { slug: 'q3-bare', to: 'https://example.com/a' },
          {
            slug: 'q3-li',
            to: 'https://example.com/a',
            title: 'Q3 — LinkedIn',
            tags: ['q3-launch'],
            notes: 'Internal only.',
          },
          { slug: 'q4-li', to: 'https://example.com/b', tags: ['q4-launch'] },
        ],
      })
      await createAuthenticatedAdmin({
        email: 'admin@example.com',
        password: 'SecurePass123!',
        name: 'Admin User',
      })

      await test.step('APP-LINKS-ORGANISATION-003: filtering narrows to one campaign', async () => {
        const text = JSON.stringify(
          await (await request.get('/api/admin/links?tag=q3-launch')).json()
        )
        expect(text).toContain('q3-li')
        expect(text).not.toContain('q4-li')
      })

      await test.step('APP-LINKS-ORGANISATION-002: notes never reach the public path', async () => {
        const redirect = await request.get('/l/q3-li', { maxRedirects: 0 })
        expect(await redirect.text()).not.toContain('Internal only')
      })

      await test.step('APP-LINKS-ORGANISATION-001: the title shows in the console and never publicly', async () => {
        // The positive half first: without it, an admin catalog that returned
        // nothing at all would satisfy the public-absence assertion below.
        const catalog = await request.get('/api/admin/links')
        expect(JSON.stringify(await catalog.json())).toContain('Q3 — LinkedIn')

        const redirect = await request.get('/l/q3-li', { maxRedirects: 0 })
        expect(await redirect.text()).not.toContain('Q3 — LinkedIn')
      })

      await test.step('APP-LINKS-ORGANISATION-004: filing metadata does not affect resolution', async () => {
        // `q3-li` carries a title, tags and notes; `q3-bare` carries none, and both
        // point at the same destination. Filing is for humans -- if it changed
        // behaviour it would be configuration wearing a label's clothes.
        const filed = await request.get('/l/q3-li', { maxRedirects: 0 })
        const bare = await request.get('/l/q3-bare', { maxRedirects: 0 })
        expect(filed.status()).toBe(bare.status())
        expect(filed.headers()['location']).toBe(bare.headers()['location'])
      })

      // The two validation criteria below drive `sovrium validate` as a CHILD
      // PROCESS -- an invalid config here cannot disturb the app booted above.

      await test.step('APP-LINKS-ORGANISATION-005: validate rejects an uppercase or malformed tag', async () => {
        const uppercase = await validateConfig({
          name: 'links-tag-case',
          links: [{ slug: 'a', to: 'https://example.com/a', tags: ['Q3-Launch'] }],
        })
        expect(uppercase.exitCode).not.toBe(0)
        expect(uppercase.stderr).toContain('lowercase')

        const spaced = await validateConfig({
          name: 'links-tag-space',
          links: [{ slug: 'a', to: 'https://example.com/a', tags: ['q3 launch'] }],
        })
        expect(spaced.exitCode).not.toBe(0)

        // Positive control: without it, a validator refusing EVERY config passes.
        const ok = await validateConfig({
          name: 'links-tag-ok',
          links: [{ slug: 'a', to: 'https://example.com/a', tags: ['q3-launch', 'social'] }],
        })
        expect(ok.exitCode).toBe(0)
      })

      await test.step('APP-LINKS-ORGANISATION-006: validate rejects an empty title and >20 tags', async () => {
        const emptyTitle = await validateConfig({
          name: 'links-empty-title',
          links: [{ slug: 'a', to: 'https://example.com/a', title: '' }],
        })
        expect(emptyTitle.exitCode).not.toBe(0)

        const tooManyTags = await validateConfig({
          name: 'links-too-many-tags',
          links: [
            {
              slug: 'a',
              to: 'https://example.com/a',
              tags: Array.from({ length: 21 }, (_, i) => `tag-${String(i)}`),
            },
          ],
        })
        expect(tooManyTags.exitCode).not.toBe(0)
      })
    }
  )
})
