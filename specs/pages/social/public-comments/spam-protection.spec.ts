/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import {
  captureCliCommand,
  cleanupTempConfigFile,
  createTempConfigFile,
} from '@/specs/fixtures/cli'
import type { APIRequestContext } from '@playwright/test'

test.use({ serverMode: 'spawn' })

/**
 * E2E Tests for Spam Protection
 *
 * Source: docs/user-stories/as-developer/pages/social/public-comments.md
 * User Story: US-PAGES-SOCIAL-PUBLIC-COMMENTS-004
 */

/**
 * Seed one real `posts` row and return its record id.
 *
 * The caller must already hold an authenticated session (record creation
 * requires one) and should `signOut()` afterwards, so the comment POSTs that
 * follow are genuine GUEST submissions — the traffic the spam guards are
 * specified against. This is the same seeding shape the sibling
 * `comment-moderation-queue.spec.ts` uses.
 *
 * Why a real id matters: a literal such as `'test-record-id'` against an INTEGER primary key is not
 * an "absent record" but a MALFORMED one, refused before any record lookup runs. With a real id the
 * verdict is read back from a row that actually exists.
 */
const seedPost = async (request: APIRequestContext, slug: string): Promise<string> => {
  const created = await request.post('/api/tables/posts/records', {
    data: { title: 'Spam protection post', slug, body: 'Post body' },
  })
  expect(created.status()).toBe(201)
  const post = (await created.json()) as {
    id?: string | number
    data?: { id?: string | number }
  }
  return String(post.id ?? post.data?.id)
}

test.describe('US-PAGES-SOCIAL-PUBLIC-COMMENTS-004: Spam Protection', () => {
  const spamSchema: any = {
    name: 'spam-protection-app',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    tables: [
      {
        name: 'posts',
        fields: [
          { name: 'title', type: 'single-line-text' },
          { name: 'slug', type: 'single-line-text' },
          { name: 'body', type: 'rich-text' },
        ],
        // `create` is declared because the bound post is seeded through
        // `POST /records` by an authenticated author (these specs then sign out
        // to exercise the guest path). A block declaring `read` and `comment`
        // gates, so an omitted `create` would 404 the seed.
        permissions: { read: 'all', create: 'authenticated', comment: 'all' },
        comments: {
          guestComments: true,
          spamProtection: {
            maxLinksBeforeModeration: 2,
            blockedWords: ['casino', 'viagra', 'crypto-scam'],
          },
        },
        unique: [{ fields: ['slug'] }],
      },
    ],
    pages: [
      {
        id: '10',
        name: 'blog-post',
        path: '/blog/:slug',
        collection: { table: 'posts', slugField: 'slug' },
        components: [
          { type: 'text', element: 'h1', content: '$record.title' },
          // Matches the APP-PAGES-PUBLIC-COMMENTS-028 pattern at the top of this file, which
          // explicitly binds the `<comments>` component to `table: 'posts'`. Without the `table`
          // prop the comments resolver cannot find the table's `guestComments` config and the
          // honeypot floor does not render — but the regression sub-step asserts the honeypot DOM
          // is present (matching the @spec at line 94).
          { type: 'comments', props: { table: 'posts', limit: 20 } },
        ],
      },
    ],
  } as const

  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-PAGES-PUBLIC-COMMENTS-028: honeypot: every guest comment form carries a hidden field, invisible to readers',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a static page whose table takes guest comments
      await startServerWithSchema({
        ...spamSchema,
        pages: [
          {
            id: '10',
            name: 'blog',
            path: '/blog',
            components: [
              { type: 'text', element: 'h1', content: 'Blog' },
              { type: 'comments', props: { table: 'posts', limit: 20 } },
            ],
          },
        ],
      })

      // WHEN: the comment form renders
      await page.goto('/blog')

      // THEN: a hidden honeypot field exists in the DOM but is not visible
      const honeypot = page.locator('[data-testid="honeypot-field"]')
      await expect(honeypot).toBeAttached()
      await expect(honeypot).toBeHidden()
    }
  )

  test(
    'APP-PAGES-PUBLIC-COMMENTS-029: honeypot: comments with filled honeypot are silently discarded (200 OK, no error)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, signOut }) => {
      // GIVEN: a page taking guest comments, and a real post to comment on
      await startServerWithSchema(spamSchema)
      await createAuthenticatedUser({ name: 'Author', email: 'author@example.com' })
      const recordId = await seedPost(request, 'honeypot-post')
      await signOut()

      // WHEN: a bot submits with the honeypot field filled
      const response = await request.post(`/api/tables/posts/records/${recordId}/comments`, {
        data: {
          content: 'Buy cheap products!',
          guestName: 'Spammer',
          guestEmail: 'spam@example.com',
          honeypot: 'I am a bot filling hidden fields',
        },
      })

      // THEN: the response is 200 OK — no error surfaced to the bot
      expect(response.status()).toBe(200)

      // AND: a legitimate guest comment on the same thread IS accepted. This
      // is the positive control: without it the absence assertion below is
      // unfalsifiable, since an empty thread satisfies it for any reason at
      // all (wrong record, unreadable thread, broken listing).
      const human = await request.post(`/api/tables/posts/records/${recordId}/comments`, {
        data: {
          content: 'Genuinely useful remark',
          guestName: 'Real Reader',
          guestEmail: 'reader@example.com',
        },
      })
      expect(human.status()).toBe(201)

      // AND: the honeypot submission was discarded, not stored. This is the
      // half of "silently discarded" a status code cannot show.
      const listed = await request.get(`/api/tables/posts/records/${recordId}/comments?limit=20`)
      expect(listed.status()).toBe(200)
      const body = (await listed.json()) as { comments?: readonly { content?: string }[] }
      const contents = (body.comments ?? []).map((c) => c.content)
      expect(contents).toContain('Genuinely useful remark')
      expect(contents).not.toContain('Buy cheap products!')
    }
  )

  test(
    'APP-PAGES-PUBLIC-COMMENTS-030: rate limit: IP-based sliding window rejects excess comments with 429 status',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, signOut }) => {
      // GIVEN: a page with rate limiting at 5 per minute, and a real post
      await startServerWithSchema(spamSchema)
      await createAuthenticatedUser({ name: 'Author', email: 'author@example.com' })
      const recordId = await seedPost(request, 'rate-limit-post')
      await signOut()

      // WHEN: 6 comments are posted rapidly from the same IP
      const results = []
      for (let i = 0; i < 6; i++) {
        const res = await request.post(`/api/tables/posts/records/${recordId}/comments`, {
          data: {
            content: `Comment number ${i + 1}`,
            guestName: 'Rapid Poster',
            guestEmail: 'rapid@example.com',
          },
        })
        results.push(res.status())
      }

      // THEN: the first 5 are admitted and only the 6th is rejected with 429.
      // Asserting the admitted five (not just the rejected sixth) is what
      // makes this a WINDOW test: a limiter that rejected everything, or a
      // request path that failed for an unrelated reason, would otherwise
      // satisfy the 429 on its own.
      expect(results.slice(0, 5)).toEqual([201, 201, 201, 201, 201])
      expect(results[5]).toBe(429)
    }
  )

  test(
    'APP-PAGES-PUBLIC-COMMENTS-031: rate limit: a guest may post five comments a minute from one address, a fixed budget',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, signOut }) => {
      // GIVEN: a page taking guest comments, declaring no limit, and a real post
      await startServerWithSchema(spamSchema)
      await createAuthenticatedUser({ name: 'Author', email: 'author@example.com' })
      const recordId = await seedPost(request, 'limit-config-post')
      await signOut()

      // WHEN: exactly 5 comments are posted (at the limit)
      const responses = []
      for (let i = 0; i < 5; i++) {
        const res = await request.post(`/api/tables/posts/records/${recordId}/comments`, {
          data: {
            content: `Limit test ${i + 1}`,
            guestName: 'Tester',
            guestEmail: 'test@example.com',
          },
        })
        responses.push(res.status())
      }

      // THEN: the fixed budget of five admits all five.
      //
      // `every(s => s !== 429)` would be satisfied by any failure status. Asserting 201 pins the
      // budget to comments that were actually accepted, so the test can distinguish "the limiter
      // let them through" from "they all failed before reaching the limiter".
      expect(responses).toEqual([201, 201, 201, 201, 201])
    }
  )

  test(
    'APP-PAGES-PUBLIC-COMMENTS-032: link threshold: comments exceeding maxLinksBeforeModeration are auto-set to pending',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, signOut }) => {
      // GIVEN: a page with maxLinksBeforeModeration: 2, and a real post
      await startServerWithSchema(spamSchema)
      await createAuthenticatedUser({ name: 'Author', email: 'author@example.com' })
      const recordId = await seedPost(request, 'link-threshold-post')
      await signOut()

      // WHEN: a comment with 3 links is posted
      const response = await request.post(`/api/tables/posts/records/${recordId}/comments`, {
        data: {
          content:
            'Check out https://spam1.example and https://spam2.example and https://spam3.example for deals!',
          guestName: 'Link Poster',
          guestEmail: 'links@example.com',
        },
      })

      // THEN: the comment is auto-set to pending for moderation. Because the record exists, this
      // status is read back off the persisted row — so the assertion covers the classifier AND the
      // persistence of its verdict, which is what "auto-set to pending" means.
      expect(response.status()).toBe(201)
      const body = await response.json()
      expect(body.status).toBe('pending')
    }
  )

  test(
    'APP-PAGES-PUBLIC-COMMENTS-033: blocked words: comments containing blocked words are auto-set to rejected',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedUser,
      createAuthenticatedAdmin,
      signOut,
    }) => {
      // GIVEN: a page with blockedWords: ['casino', 'viagra', 'crypto-scam']
      await startServerWithSchema(spamSchema)
      await createAuthenticatedUser({ name: 'Author', email: 'author@example.com' })
      const recordId = await seedPost(request, 'blocked-words-post')
      await signOut()

      // WHEN: a comment containing a blocked word is posted
      const response = await request.post(`/api/tables/posts/records/${recordId}/comments`, {
        data: {
          content: 'Visit our casino for great bonuses!',
          guestName: 'Blocked User',
          guestEmail: 'blocked@example.com',
        },
      })

      // THEN: the comment is auto-rejected
      expect(response.status()).toBe(201)
      const body = await response.json()
      expect(body.status).toBe('rejected')

      // AND: the verdict is durable — an admin, who sees every moderation
      // status, finds the rejected comment in the thread.
      //
      // Reading the row back is what shows a comment classified AND persisted, which a 201 envelope
      // alone does not.
      await createAuthenticatedAdmin()
      const listed = await request.get(`/api/tables/posts/records/${recordId}/comments?limit=20`)
      expect(listed.status()).toBe(200)
      const thread = (await listed.json()) as { comments?: readonly { content?: string }[] }
      expect(
        (thread.comments ?? []).some((c) => c.content === 'Visit our casino for great bonuses!')
      ).toBe(true)
    }
  )

  test(
    'APP-PAGES-PUBLIC-COMMENTS-034: a table taking guest comments with no spamProtection block still discards a filled honeypot',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, signOut }) => {
      // GIVEN: a table with guestComments: true but no explicit spamProtection config
      await startServerWithSchema({
        ...spamSchema,
        tables: [
          {
            ...spamSchema.tables[0],
            comments: { guestComments: true },
          },
        ],
      })
      await createAuthenticatedUser({ name: 'Author', email: 'author@example.com' })
      const recordId = await seedPost(request, 'zero-config-post')
      await signOut()

      // WHEN: a bot fills the honeypot field
      const response = await request.post(`/api/tables/posts/records/${recordId}/comments`, {
        data: {
          content: 'Default protection test',
          guestName: 'Bot',
          guestEmail: 'bot@example.com',
          honeypot: 'filled by bot',
        },
      })

      // THEN: the default honeypot protection kicks in (silent discard)
      expect(response.status()).toBe(200)

      // AND: a comment WITHOUT the honeypot still lands — the positive
      // control that makes the absence assertion below falsifiable.
      const human = await request.post(`/api/tables/posts/records/${recordId}/comments`, {
        data: {
          content: 'Zero-config human comment',
          guestName: 'Real Reader',
          guestEmail: 'reader@example.com',
        },
      })
      expect(human.status()).toBe(201)

      // AND: the bot's submission was discarded, not stored.
      const listed = await request.get(`/api/tables/posts/records/${recordId}/comments?limit=20`)
      const body = (await listed.json()) as { comments?: readonly { content?: string }[] }
      const contents = (body.comments ?? []).map((c) => c.content)
      expect(contents).toContain('Zero-config human comment')
      expect(contents).not.toContain('Default protection test')
    }
  )

  test(
    'APP-PAGES-PUBLIC-COMMENTS-035: all spam checks run server-side (not bypassable via API)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, signOut }) => {
      // GIVEN: a page with spam protection enabled
      await startServerWithSchema(spamSchema)
      await createAuthenticatedUser({ name: 'Author', email: 'author@example.com' })
      const recordId = await seedPost(request, 'server-side-post')
      await signOut()

      // WHEN: a direct API call attempts to bypass spam checks with a blocked word
      const response = await request.post(`/api/tables/posts/records/${recordId}/comments`, {
        data: {
          content: 'Buy viagra online now!',
          guestName: 'Direct API',
          guestEmail: 'api@example.com',
        },
      })

      // THEN: the server-side check still catches it
      expect(response.status()).toBe(201)
      const body = await response.json()
      expect(body.status).toBe('rejected')
    }
  )

  test(
    'APP-PAGES-PUBLIC-COMMENTS-052: spamProtection.honeypot and rateLimitPerIp are refused when the config is read, naming the protection that is always on',
    { tag: ['@spec', '@domain:pages'] },
    async () => {
      // GIVEN: blog tables written for 0.47 that turned the honeypot off, or
      //        raised the guest rate limit
      const honeypotOff = blogWithSpamProtection({ honeypot: false })
      const raisedLimit = blogWithSpamProtection({ rateLimitPerIp: 50 })

      // WHEN: each config is validated
      // THEN: each is refused, naming the key and the protection that replaces it
      await expectValidateRefuses(honeypotOff, ['`honeypot` has been removed', 'always'])
      await expectValidateRefuses(raisedLimit, [
        '`rateLimitPerIp` has been removed',
        'five comments a minute',
      ])
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-PAGES-PUBLIC-COMMENTS-SPAM-REGRESSION: spam protection layers work correctly',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, request, page, createAuthenticatedUser, signOut }) => {
      // The regression step that asserts honeypot DOM presence requires a page that renders WITHOUT
      // depending on a seeded `posts` record (the page-route in `spamSchema` uses `collection: {
      // table: 'posts', slugField: 'slug' }` which 404s for any slug missing a record). Mirror the
      // @spec-028 pattern by booting with a static `/blog` page in addition to the collection-bound
      // `/blog/:slug` page.
      await startServerWithSchema(
        {
          ...spamSchema,
          pages: [
            {
              id: '11',
              name: 'blog',
              path: '/blog',
              components: [
                { type: 'text', element: 'h1', content: 'Blog' },
                { type: 'comments', props: { table: 'posts', limit: 20 } },
              ],
            },
            ...spamSchema.pages,
          ],
        },
        // Declares one trusted proxy hop, which is what makes the per-step
        // `X-Forwarded-For` headers below mean anything. Without it the app is
        // (correctly) direct-bound and believes no forwarding header, so every
        // step keys on the same loopback peer and shares one 5-slot budget.
        // Simulating distinct clients REQUIRES telling the app a proxy is in front of it.
        { env: { TRUSTED_PROXY_HOPS: '1' } }
      )

      // Seed the record every comment step below posts against, then drop the
      // session so those posts are guest submissions. See `seedPost` for why the id has to be a
      // real one.
      await createAuthenticatedUser({ name: 'Author', email: 'author@example.com' })
      const recordId = await seedPost(request, 'regression-post')
      await signOut()

      // ── Rate-limit bucket isolation — DO NOT REMOVE THESE HEADERS ────────
      //
      // The comment limiter keys on `comments-<table>:<ipHash>` with a budget
      // of 5 per 60s, reset once per SERVER BOOT. This regression is one boot,
      // so every step below shares ONE budget unless it declares its own IP.
      // The limiter keys on the address resolved for the request, so setting
      // `X-Forwarded-For` puts a step in its own bucket — but ONLY because this
      // server was booted with `TRUSTED_PROXY_HOPS: '1'` above. Both halves are
      // required: drop the env override and these headers become inert.
      //
      // Why it is load-bearing here: -030 needs 6 posts and -031 needs 5.
      // Left on the default bucket they would consume 10 of 5 slots, and the
      // later comment steps (-032, -033, -035) would start returning 429 —
      // failing in a step that looks unrelated to the one that broke it.
      //
      // The side benefit is worth as much as the fix: because each
      // budget-consuming step owns its bucket, these steps are now
      // ORDER-INDEPENDENT. Reordering the regression can no longer starve a
      // later step. The remaining comment steps share the default bucket and
      // spend 3 of 5 between them (-029's honeypot post is discarded before
      // the limiter, so it costs nothing) — leaving 2 slots of headroom. A
      // NEW budget-consuming step added to the default bucket must take its
      // own IP too.
      //
      // Same technique, same limiter: `specs/forms/anti-spam.spec.ts`.
      const rateLimitWindowIp = '198.51.100.30'
      const rateLimitBudgetIp = '198.51.100.31'

      await test.step('APP-PAGES-PUBLIC-COMMENTS-028: honeypot field rendered but hidden', async () => {
        await page.goto('/blog')
        const honeypot = page.locator('[data-testid="honeypot-field"]')
        await expect(honeypot).toBeAttached()
        await expect(honeypot).toBeHidden()
      })

      await test.step('APP-PAGES-PUBLIC-COMMENTS-029: honeypot silently discards spam', async () => {
        const res = await request.post(`/api/tables/posts/records/${recordId}/comments`, {
          data: {
            content: 'Spam!',
            guestName: 'Bot',
            guestEmail: 'bot@example.com',
            honeypot: 'filled',
          },
        })
        expect(res.status()).toBe(200)
      })

      await test.step('APP-PAGES-PUBLIC-COMMENTS-030: sliding window rejects the excess comment with 429', async () => {
        // Own bucket (see the header note above) — this step deliberately
        // exhausts a full 5-slot budget, which is only safe because the IP is
        // its own. Posts are sequential: the window counts requests as they
        // land, so firing them in parallel would make the cutoff arbitrary.
        const statuses: number[] = []
        for (let i = 0; i < 6; i++) {
          const res = await request.post(`/api/tables/posts/records/${recordId}/comments`, {
            data: {
              content: `Rapid comment ${i + 1}`,
              guestName: 'Rapid Poster',
              guestEmail: 'rapid@example.com',
            },
            headers: { 'X-Forwarded-For': rateLimitWindowIp },
          })
          statuses.push(res.status())
        }
        // Asserting the admitted five — not just the rejected sixth — is what
        // makes this a WINDOW test. A limiter that rejected everything, or a
        // request path failing for an unrelated reason, would satisfy a bare
        // 429 assertion on its own. Mirrors the @spec at -030.
        expect(statuses.slice(0, 5)).toEqual([201, 201, 201, 201, 201])
        expect(statuses[5]).toBe(429)
      })

      await test.step('APP-PAGES-PUBLIC-COMMENTS-031: the fixed budget admits five', async () => {
        // A second fresh bucket. This step's claim is that the fixed budget of
        // five is honoured, which is only meaningful
        // against an unspent bucket — on a shared one it would be asserting
        // whatever slots happened to be left.
        const statuses: number[] = []
        for (let i = 0; i < 5; i++) {
          const res = await request.post(`/api/tables/posts/records/${recordId}/comments`, {
            data: {
              content: `Budget test ${i + 1}`,
              guestName: 'Budget Tester',
              guestEmail: 'budget@example.com',
            },
            headers: { 'X-Forwarded-For': rateLimitBudgetIp },
          })
          statuses.push(res.status())
        }
        // 201 (not merely "not 429") pins the budget to comments that were
        // actually accepted, so this distinguishes "the limiter let them
        // through" from "they all failed before reaching the limiter".
        expect(statuses).toEqual([201, 201, 201, 201, 201])
      })

      await test.step('APP-PAGES-PUBLIC-COMMENTS-032: link threshold triggers moderation', async () => {
        const res = await request.post(`/api/tables/posts/records/${recordId}/comments`, {
          data: {
            content: 'Visit https://a.example https://b.example https://c.example',
            guestName: 'Linker',
            guestEmail: 'link@example.com',
          },
        })
        expect((await res.json()).status).toBe('pending')
      })

      await test.step('APP-PAGES-PUBLIC-COMMENTS-033: blocked words auto-reject', async () => {
        const res = await request.post(`/api/tables/posts/records/${recordId}/comments`, {
          data: {
            content: 'Visit our casino!',
            guestName: 'Blocked',
            guestEmail: 'blocked@example.com',
          },
        })
        expect((await res.json()).status).toBe('rejected')
      })

      await test.step('APP-PAGES-PUBLIC-COMMENTS-034: a filled honeypot is discarded with no honeypot option declared', async () => {
        // The table declares no honeypot (there is no such option), so this is the always-on trap;
        // -029's discard above is the same proof on this boot.
        const res = await request.post(`/api/tables/posts/records/${recordId}/comments`, {
          data: {
            content: 'Default protection test',
            guestName: 'Bot',
            guestEmail: 'bot@example.com',
            honeypot: 'filled by bot',
          },
        })
        expect(res.status()).toBe(200)
        expect(await res.json()).toEqual({ success: true, discarded: true })
      })

      await test.step('APP-PAGES-PUBLIC-COMMENTS-035: server-side checks not bypassable', async () => {
        const res = await request.post(`/api/tables/posts/records/${recordId}/comments`, {
          data: {
            content: 'Buy viagra cheap!',
            guestName: 'API bypass',
            guestEmail: 'bypass@example.com',
          },
        })
        expect((await res.json()).status).toBe('rejected')
      })

      await test.step('APP-PAGES-PUBLIC-COMMENTS-052: a spam option turning off or tuning the always-on protection is refused', async () => {
        await expectValidateRefuses(blogWithSpamProtection({ honeypot: false }), [
          '`honeypot` has been removed',
        ])
        await expectValidateRefuses(blogWithSpamProtection({ rateLimitPerIp: 50 }), [
          '`rateLimitPerIp` has been removed',
        ])
      })
    }
  )
})

/** A blog whose guest comments carry `tuning` in `spamProtection`, as a 0.47 config could. */
function blogWithSpamProtection(
  tuning: Readonly<Record<string, unknown>>
): Readonly<Record<string, unknown>> {
  return {
    name: 'neighbourhood-blog',
    tables: [
      {
        id: 1,
        name: 'posts',
        fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
        permissions: { read: 'all', comment: 'all' },
        comments: { guestComments: true, spamProtection: { blockedWords: ['casino'], ...tuning } },
      },
    ],
  }
}

/** Validate `config` with the CLI and assert it is refused with every phrase in `mustSay`. */
async function expectValidateRefuses(
  config: Readonly<Record<string, unknown>>,
  mustSay: readonly string[]
): Promise<void> {
  const configPath = await createTempConfigFile(JSON.stringify(config), 'json')
  try {
    const result = await captureCliCommand('validate', [configPath])
    expect(result.exitCode).toBe(1)
    for (const phrase of mustSay) expect(result.stderr).toContain(phrase)
  } finally {
    await cleanupTempConfigFile(configPath)
  }
}
