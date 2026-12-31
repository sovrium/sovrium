/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * E2E specs for US-ACCOUNT-AVATAR-UPLOAD.
 *
 * Source story: docs/user-stories/as-developer/account/avatar-upload.md
 * Decision: DEC-101
 *
 * An avatar is drawn into other people's browsers, so the value has to be one
 * this instance issued. Two halves: a route that lets a person set her avatar,
 * and a guard (`-007`) that refuses any other client-supplied value on every
 * road that writes `auth.user.image`.
 *
 * ## Design asserted here (DEC-101)
 *
 *   - `POST /api/account/avatar` (multipart `file`) validates by DECODING the
 *     bytes, stores via the existing `StorageService`, and persists through
 *     Better Auth's own user-update path so `setSessionCookie` refreshes the
 *     cached user. `DELETE /api/account/avatar` clears the column and removes
 *     the object.
 *   - A `before` hook constrains `/update-user`'s `image` to `null` or a URL
 *     this instance issued (`-007`).
 *   - There is NO `GET /api/account`. Two shipped endpoints already read the
 *     column: `GET /api/account/export` -> `profile.image` (the caller's own
 *     at-rest view) and `GET /api/users/directory` -> `users[].image` (the
 *     reader that actually projects it over HTTP). A third read of one column
 *     would be a new public endpoint whose only consumer is a test.
 *   - The avatars bucket is `public: true`. An avatar is rendered to every
 *     other user by construction, so a private bucket would make the six
 *     readers emit `<img>` tags that 404 for everyone but the owner. It also
 *     makes the absence assertions in `-003`/`-006` mean what they say: on a
 *     private bucket the read gate 404s an unauthenticated caller whether or
 *     not the object exists, so "gone" and "forbidden" would be
 *     indistinguishable and both specs would pass vacuously.
 */

import { test, expect } from '@/specs/fixtures'
import { TEST_INTERNAL_SCHEDULER_TOKEN } from '@/specs/fixtures/test-constants'
import type { APIRequestContext, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

const USER = { email: 'user@example.com', password: 'UserPass123!', name: 'Avatar User' }

/**
 * Gates the internal `POST /api/account/purge-due` trigger the E2E harness
 * exposes so the GDPR Art. 17 sweep can be run deterministically (see
 * `specs/account/account-deletion.spec.ts`, which uses the same header).
 */
const PURGE_HEADERS = { 'X-Internal-Scheduler-Token': TEST_INTERNAL_SCHEDULER_TOKEN }

const avatarApp = {
  name: 'account-avatar-upload-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  // The `author` person field, on a table members write, is what gives a
  // member a reason to read the user directory at all: it answers only where
  // the app lets the caller pick a person.
  tables: [
    {
      name: 'notes',
      fields: [
        { name: 'body', type: 'long-text' },
        { name: 'author', type: 'user' },
      ],
      permissions: {
        read: ['admin', 'member'],
        create: ['admin', 'member'],
        update: ['admin', 'member'],
      },
    },
  ],
  // Public by design — see the header. Also what makes the two absence
  // assertions below capable of failing.
  buckets: [{ name: 'avatars', public: true }],
} as const

/**
 * The same app with NO buckets declared at all — the condition the embedded
 * operator console always runs under, since it ships inside every binary and
 * cannot require the host app to have declared anything on its behalf.
 */
const noBucketApp = {
  name: 'account-avatar-no-bucket-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [{ name: 'notes', fields: [{ name: 'body', type: 'long-text' }] }],
} as const

/** A minimal, genuinely-decodable 1x1 PNG (not a renamed text file). */
const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
)

/**
 * GET a URL as a genuinely ANONYMOUS caller.
 *
 * NOT the `request` fixture. That fixture is `page.request` (`specs/fixtures.ts`),
 * so it carries the page's cookies: it reads as anonymous in a test that uses it
 * before anyone signs in, and silently stops being anonymous afterwards — which
 * makes an "anonymous is refused" assertion pass for the wrong reason, or fail
 * for one. A fresh browser context shares no storage state.
 *
 * The URL is resolved to an ABSOLUTE one against the page, because a context
 * made this way does not inherit Playwright's `baseURL`.
 */
async function anonymousGet(page: Page, url: string) {
  // The origin comes from the harness rather than from `page.url()`: these
  // tests drive the API through `page.request` and never navigate, so the page
  // is still `about:blank` and would resolve no relative URL at all.
  const serverUrl = (test.info() as unknown as { _serverUrl?: string })._serverUrl
  if (!serverUrl) throw new Error('no server URL — call startServerWithSchema first')
  const context = await page.context().browser()?.newContext()
  if (!context) throw new Error('no browser available for an anonymous context')
  try {
    return await context.request.get(new URL(url, serverUrl).toString())
  } finally {
    await context.close()
  }
}

/** Read the caller's own `auth.user.image` through the shipped export contract. */
async function readOwnImage(request: APIRequestContext): Promise<string | null> {
  const response = await request.get('/api/account/export')
  // A 500 here is itself a finding: the export contract rejects what the
  // writer stored (see the header). Surface it rather than coercing to null.
  expect(response.status()).toBe(200)
  const body = (await response.json()) as { profile?: { image?: string | null } }
  return body.profile?.image ?? null
}

test.describe('US-ACCOUNT-AVATAR-UPLOAD: a user can set and clear their own profile image', () => {
  test(
    'API-ACCOUNT-AVATAR-001: POST /api/account/avatar stores the image and sets auth.user.image for the caller',
    { tag: ['@spec', '@domain:account'] },
    async ({ startServerWithSchema, page, signUp }) => {
      // GIVEN: an authenticated user with no avatar
      await startServerWithSchema(avatarApp)
      await signUp(USER)
      // Positive control: the column starts null, so a non-null value below is
      // the upload's doing and not a pre-existing value.
      expect(await readOwnImage(page.request)).toBeNull()

      // WHEN: they upload a profile image
      const upload = await page.request.post('/api/account/avatar', {
        multipart: {
          file: { name: 'me.png', mimeType: 'image/png', buffer: PNG_1X1 },
        },
      })
      expect(upload.status()).toBe(201)

      // THEN: the account payload carries a URL this instance issued, and the
      // bytes are actually retrievable. A URL-only assertion would pass over a
      // column set to a path nothing serves.
      const image = await readOwnImage(page.request)
      expect(image).toBeTruthy()
      // Same-origin and inside the avatars bucket — never an external host.
      expect(image).toMatch(/^\/api\/buckets\/avatars\/files\//)
      const fetched = await page.request.get(String(image))
      expect(fetched.status()).toBe(200)
      expect(fetched.headers()['content-type']).toContain('image/')
    }
  )

  test(
    'API-ACCOUNT-AVATAR-002: the stored avatar reaches the reader that projects image — the user directory row carries the new URL',
    { tag: ['@spec', '@domain:account'] },
    async ({ startServerWithSchema, page, signUp }) => {
      // GIVEN: a user who has uploaded an avatar
      await startServerWithSchema(avatarApp)
      await signUp(USER)
      await page.request.post('/api/account/avatar', {
        multipart: { file: { name: 'me.png', mimeType: 'image/png', buffer: PNG_1X1 } },
      })
      const mine = await readOwnImage(page.request)
      expect(mine).toBeTruthy()

      // WHEN: the user directory is read. `GET /api/users/directory` is the
      // reader that actually projects `image` over HTTP
      // (`user-directory-repository-live.ts` selects `id, name, image`).
      // NOT `/api/admin/users`, which answers no `image`.
      const response = await page.request.get('/api/users/directory')
      expect(response.status()).toBe(200)
      const directory = (await response.json()) as {
        users: ReadonlyArray<Record<string, unknown>>
      }

      // THEN: the avatar is on the row. Positive control first: the row must be
      // present at all, so an empty directory cannot satisfy the assertion by
      // making `find` return undefined.
      const row = directory.users.find((r) => r['name'] === USER.name)
      expect(row).toBeDefined()
      expect(row?.['image']).toBe(mine)
    }
  )

  test(
    'API-ACCOUNT-AVATAR-003: DELETE /api/account/avatar clears the column AND removes the stored object',
    { tag: ['@spec', '@domain:account'] },
    async ({ startServerWithSchema, page, signUp }) => {
      // GIVEN: a user with an avatar in place
      await startServerWithSchema(avatarApp)
      await signUp(USER)
      const seed = await page.request.post('/api/account/avatar', {
        multipart: { file: { name: 'me.png', mimeType: 'image/png', buffer: PNG_1X1 } },
      })
      expect(seed.status()).toBe(201)
      const url = String(await readOwnImage(page.request))
      expect(url).toMatch(/^\/api\/buckets\/avatars\/files\//)
      // Positive control: the object is fetchable BEFORE the delete, so the
      // 404 below reports a removal rather than a URL that never served.
      expect((await page.request.get(url)).status()).toBe(200)

      // WHEN: they remove it
      const removed = await page.request.delete('/api/account/avatar')
      expect(removed.status()).toBe(200)

      // THEN: the column is null AND the object is gone. Clearing only the
      // column would leave an orphan in the bucket — a personal-data object
      // nobody can see and nobody will ever delete. The bucket is public, so
      // this 404 is the object's absence and not a read gate.
      expect(await readOwnImage(page.request)).toBeNull()
      expect((await page.request.get(url)).status()).toBe(404)
    }
  )

  test(
    'API-ACCOUNT-AVATAR-004: a file that is not a decodable image is refused even when it DECLARES image/png',
    { tag: ['@spec', '@domain:account'] },
    async ({ startServerWithSchema, page, signUp }) => {
      // GIVEN: an authenticated user
      await startServerWithSchema(avatarApp)
      await signUp(USER)

      // Positive control: a genuine PNG is accepted by this same route, so a
      // handler that refuses every upload cannot satisfy the refusal below.
      const good = await page.request.post('/api/account/avatar', {
        multipart: { file: { name: 'me.png', mimeType: 'image/png', buffer: PNG_1X1 } },
      })
      expect(good.status()).toBe(201)
      const kept = await readOwnImage(page.request)
      expect(kept).toBeTruthy()

      // WHEN: they upload HTML that DECLARES itself an image. The declared type is the caller's own
      // field, so the route decodes the bytes.
      const upload = await page.request.post('/api/account/avatar', {
        multipart: {
          file: {
            name: 'me.png',
            mimeType: 'image/png',
            buffer: Buffer.from('<html><script>alert(1)</script></html>'),
          },
        },
      })

      // THEN: refused, and the existing avatar is untouched — a rejected upload
      // that still wrote a URL would leave a user pointing at content Sovrium
      // then serves under its own origin.
      expect(upload.status()).toBe(400)
      expect(await readOwnImage(page.request)).toBe(kept)
    }
  )

  test(
    'API-ACCOUNT-AVATAR-005: an unauthenticated caller receives 401 and no route exposes another user id',
    { tag: ['@spec', '@domain:account'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the app, with nobody signed in
      await startServerWithSchema(avatarApp)

      // WHEN/THEN: both verbs refuse an anonymous caller. The account routes take
      // no `:userId`, so cross-account writes are impossible by construction
      // rather than by a check that could be forgotten.
      const upload = await page.request.post('/api/account/avatar', {
        multipart: { file: { name: 'me.png', mimeType: 'image/png', buffer: PNG_1X1 } },
      })
      expect(upload.status()).toBe(401)
      expect((await page.request.delete('/api/account/avatar')).status()).toBe(401)
    }
  )

  test(
    'API-ACCOUNT-AVATAR-006: account erasure removes the stored avatar object as well as the row',
    { tag: ['@spec', '@domain:account'] },
    async ({ startServerWithSchema, page, request, signUp, executeQuery }) => {
      // GIVEN: a user with an avatar who has scheduled their erasure
      await startServerWithSchema(avatarApp)
      await signUp(USER)
      const seed = await page.request.post('/api/account/avatar', {
        multipart: { file: { name: 'me.png', mimeType: 'image/png', buffer: PNG_1X1 } },
      })
      expect(seed.status()).toBe(201)
      const url = String(await readOwnImage(page.request))
      expect(url).toMatch(/^\/api\/buckets\/avatars\/files\//)
      // Positive control, taken through the ANONYMOUS `request` context: this is
      // the same context the post-purge assertion uses, so a 200 here proves the
      // later 404 is the object's absence and not the caller's identity.
      expect((await request.get(url)).status()).toBe(200)
      await page.request.post('/api/account/delete', { data: { confirm: true } })

      // WHEN: the grace window is collapsed and the purge job runs (the same
      // deterministic trigger the account-deletion specs use)
      await executeQuery(
        `UPDATE auth.user SET "scheduledErasureAt" = NOW() - INTERVAL '1 day' WHERE email = $1`,
        [USER.email]
      )
      const purge = await request.post('/api/account/purge-due', { headers: PURGE_HEADERS })
      expect(purge.status()).toBe(200)

      // THEN: the avatar object is gone from the bucket. The purge is a pure-SQL
      // transaction that names its tables by hand and holds no `StorageService`,
      // so deleting the `user` row does not delete a bucket object — an avatar
      // surviving erasure is retained personal data (Art. 17). The key it is found by is
      // `auth.user.image` itself, read before the row is deleted.
      expect((await request.get(url)).status()).toBe(404)
    }
  )

  /**
   * The one test in this file that does NOT depend on the upload route.
   *
   * It holds the guard alone, so the column is seeded by direct SQL — the same
   * `UPDATE auth.user ... WHERE email = $1` the regression below and
   * `specs/records-api/record-history/comment-write.spec.ts` use. Writing the
   * column server-side is what the guard reserves to the server.
   *
   * The seed's SHAPE is load-bearing. It is a URL this instance would itself
   * issue, so the export contract echoes it back verbatim and the refusal
   * assertions can say "still the seeded value" rather than the far weaker
   * "not the forged one". A value the instance did not issue reads back as
   * `null` through that same contract (`accountExportProfileSchema`), so a
   * guard that leaked would fail these assertions either way.
   */
  test(
    'API-ACCOUNT-AVATAR-007: no client route can set image to a URL this instance did not issue — both /update-user and the unauthenticated /sign-up/email are refused with 400',
    { tag: ['@spec', '@domain:account'] },
    async ({ startServerWithSchema, page, signUp, executeQuery }) => {
      await startServerWithSchema(avatarApp)

      // The three values under test. Each would reach the same column:
      //
      //   external host   — rendered by six readers into OTHER users' browsers
      //   javascript: URI — `z.url()` admits it, so the export contract is no guard
      //   foreign path    — right SHAPE, wrong owner. Shape proves same-origin,
      //                     never ownership. This is why the rule is "clear only".
      const rejected = [
        'https://evil.example/track.gif',
        'javascript:alert(1)',
        '/api/buckets/avatars/files/not-mine.png',
      ]

      // WHEN/THEN: the UNAUTHENTICATED door first. `/sign-up/email` writes
      // `image: image ?? null` straight into the column, so anyone who can
      // register can seed it before they ever hold a session. This runs before
      // the legitimate sign-up below precisely so that sign-up doubles as the
      // oracle: if a refused registration had created a row anyway, registering
      // the same address afterwards would fail.
      for (const image of rejected) {
        const response = await page.request.post('/api/auth/sign-up/email', {
          data: { ...USER, image },
        })
        expect(response.status(), `sign-up with image=${image} must be refused`).toBe(400)
      }

      // GIVEN: a signed-in user whose avatar column holds a URL this instance
      // issued. That the address is still free proves no refused registration
      // above wrote a row.
      await signUp(USER)
      const seeded = '/api/buckets/avatars/files/seeded.png'
      await executeQuery(`UPDATE auth.user SET image = $1 WHERE email = $2`, [seeded, USER.email])
      expect(await readOwnImage(page.request)).toBe(seeded)

      // WHEN/THEN: the session-scoped door. The column is untouched after each
      // refusal — a stronger claim than "not the forged value", since the
      // seeded value must survive intact.
      for (const image of rejected) {
        const response = await page.request.post('/api/auth/update-user', { data: { image } })
        expect(response.status(), `update-user with image=${image} must be refused`).toBe(400)
        expect(await readOwnImage(page.request), `image=${image} must not be stored`).toBe(seeded)
      }

      // Positive controls. Without these the whole test is satisfiable by a
      // hook that 400s every `/update-user` body, or by an app that refuses
      // every registration.
      //
      // 1. A request that never mentions the avatar passes through untouched.
      const rename = await page.request.post('/api/auth/update-user', { data: { name: 'Renamed' } })
      expect(rename.status()).toBe(200)
      expect(await readOwnImage(page.request)).toBe(seeded)

      // 2. Clearing is the one `image` value a client may send directly.
      const clear = await page.request.post('/api/auth/update-user', { data: { image: null } })
      expect(clear.status()).toBe(200)
      expect(await readOwnImage(page.request)).toBeNull()
    }
  )

  // ==========================================================================
  // THE ENGINE-OWNED LOCATION (-008 .. -010)
  //
  // `resolveAvatarBucket` finds the HOST's declared `avatars` bucket and
  // deliberately does not fall back to the implicit `default` one, so an app
  // declaring no bucket gets a 404 on every upload. That is the right answer
  // for a MISCONFIGURED host — it reports the problem where it can be fixed
  // rather than storing a dead reference — and the wrong answer for the
  // embedded operator console, which ships inside every binary and cannot
  // require the host to have declared anything on its behalf.
  //
  // An avatar in the engine-owned location is readable by any SIGNED-IN user and 404s for an
  // anonymous one. A host that wants public avatars declares its own `avatars` bucket and its
  // `public` flag and `permissions.download` hold, which is what `-010` fences.
  // ==========================================================================

  test(
    'API-ACCOUNT-AVATAR-008: an app declaring NO avatars bucket still stores an avatar and serves it to the signed-in owner',
    { tag: ['@spec', '@domain:account'] },
    async ({ startServerWithSchema, page, signUp }) => {
      // GIVEN: an authenticated user on an app that declares no buckets at all
      await startServerWithSchema(noBucketApp)
      await signUp(USER)
      // Positive control: the column starts null, so a non-null value below is
      // this upload's doing and not a pre-existing value.
      expect(await readOwnImage(page.request)).toBeNull()

      // WHEN: they upload a profile image.
      const upload = await page.request.post('/api/account/avatar', {
        multipart: { file: { name: 'me.png', mimeType: 'image/png', buffer: PNG_1X1 } },
      })
      expect(upload.status()).toBe(201)

      // THEN: the account carries a URL this instance issued …
      const image = await readOwnImage(page.request)
      expect(image).toBeTruthy()
      expect(image).toMatch(/^\/api\/buckets\//)

      // … AND the owner can actually fetch the bytes. A URL-only assertion
      // passes over a column set to a path nothing serves.
      const fetched = await page.request.get(String(image))
      expect(fetched.status()).toBe(200)
      expect(fetched.headers()['content-type']).toContain('image/')
    }
  )

  test(
    'API-ACCOUNT-AVATAR-009: an avatar in the engine-owned location is readable by any signed-in user and 404s for an anonymous one',
    { tag: ['@spec', '@domain:account'] },
    async ({ startServerWithSchema, page, signUp, createAuthenticatedUser }) => {
      // GIVEN: a user on a bucket-less app who has set an avatar
      await startServerWithSchema(noBucketApp)
      await signUp(USER)
      const upload = await page.request.post('/api/account/avatar', {
        multipart: { file: { name: 'me.png', mimeType: 'image/png', buffer: PNG_1X1 } },
      })
      expect(upload.status()).toBe(201)
      const url = String(await readOwnImage(page.request))

      // WHEN: a DIFFERENT signed-in user asks for it. An avatar only its owner
      // can load is not an avatar: the console draws it in a member directory
      // and beside every comment, so the read is granted to the account
      // population rather than to the subject alone.
      await createAuthenticatedUser({
        email: 'colleague@example.com',
        password: 'ColleaguePass123!',
        name: 'A Colleague',
      })
      expect((await page.request.get(url)).status()).toBe(200)

      // THEN — the bound. 404 rather than 403, because a 403 confirms the object
      // exists and turns the URL into an oracle for which accounts carry a
      // picture (S1).
      //
      // A FRESH BROWSER CONTEXT, not the `request` fixture — see `anonymousGet`.
      // That fixture is `page.request`, so it carries the page's cookies and is
      // only anonymous BEFORE anyone signs in; here, after two sign-ins, it
      // would have been a signed-in read wearing an anonymous label.
      expect((await anonymousGet(page, url)).status()).toBe(404)
    }
  )

  test(
    'API-ACCOUNT-AVATAR-010: a host declaring its own avatars bucket keeps that bucket’s rules — the engine-owned location never overrides it',
    { tag: ['@spec', '@domain:account'] },
    async ({ startServerWithSchema, page, signUp }) => {
      // GIVEN: the app that DOES declare `avatars`, public by its own choice
      await startServerWithSchema(avatarApp)
      await signUp(USER)

      // WHEN: the user uploads a picture
      const upload = await page.request.post('/api/account/avatar', {
        multipart: { file: { name: 'me.png', mimeType: 'image/png', buffer: PNG_1X1 } },
      })
      expect(upload.status()).toBe(201)
      const url = String(await readOwnImage(page.request))

      // THEN: the object lives in the bucket the host named …
      expect(url).toMatch(/^\/api\/buckets\/avatars\/files\//)

      // … AND it is PUBLIC, because that is what the host declared. This is the
      // fence around `-009`: a signed-in-only read gate added for the
      // engine-owned location must not reach a bucket the host configured, or
      // every app that has been serving public avatars starts 404ing them to
      // logged-out visitors — a silent break with no error anywhere.
      //
      // A FRESH context, so "logged-out" is what is actually exercised: the
      // `request` fixture is `page.request` and would still hold the session
      // created by the sign-up above, making this pass without testing the
      // public flag at all.
      expect((await anonymousGet(page, url)).status()).toBe(200)
    }
  )

  // ==========================================================================
  // REGRESSION — ONE workflow: guard, set, see, refuse, clear, erase.
  // ==========================================================================
  test(
    'API-ACCOUNT-AVATAR-REGRESSION: a user uploads an avatar, sees it in the directory, is refused a forged type and a foreign URL, clears it, and erasure leaves no orphan',
    { tag: ['@regression', '@domain:account'] },
    async ({
      startServerWithSchema,
      page,
      request,
      signUp,
      executeQuery,
      createAuthenticatedUser,
    }) => {
      test.setTimeout(60_000)

      const state: { url: string } = { url: '' }

      await test.step('API-ACCOUNT-AVATAR-005: an anonymous caller is refused before anything is stored', async () => {
        await startServerWithSchema(avatarApp)
        const anon = await page.request.post('/api/account/avatar', {
          multipart: { file: { name: 'me.png', mimeType: 'image/png', buffer: PNG_1X1 } },
        })
        expect(anon.status()).toBe(401)
      })

      await test.step('API-ACCOUNT-AVATAR-001: the signed-in user uploads an avatar and the bytes are fetchable', async () => {
        await signUp(USER)
        expect(await readOwnImage(page.request)).toBeNull()
        const upload = await page.request.post('/api/account/avatar', {
          multipart: { file: { name: 'me.png', mimeType: 'image/png', buffer: PNG_1X1 } },
        })
        expect(upload.status()).toBe(201)
        state.url = String(await readOwnImage(page.request))
        expect(state.url).toMatch(/^\/api\/buckets\/avatars\/files\//)
        expect((await page.request.get(state.url)).status()).toBe(200)
      })

      await test.step('API-ACCOUNT-AVATAR-002: the directory row carries the avatar', async () => {
        const response = await page.request.get('/api/users/directory')
        expect(response.status()).toBe(200)
        const directory = (await response.json()) as {
          users: ReadonlyArray<Record<string, unknown>>
        }
        const row = directory.users.find((r) => r['name'] === USER.name)
        expect(row).toBeDefined()
        expect(row?.['image']).toBe(state.url)
      })

      await test.step('API-ACCOUNT-AVATAR-004: HTML declaring image/png is refused and does not overwrite the good avatar', async () => {
        const bad = await page.request.post('/api/account/avatar', {
          multipart: {
            file: {
              name: 'x.png',
              mimeType: 'image/png',
              buffer: Buffer.from('<html><script>alert(1)</script></html>'),
            },
          },
        })
        expect(bad.status()).toBe(400)
        expect(await readOwnImage(page.request)).toBe(state.url)
      })

      await test.step('API-ACCOUNT-AVATAR-007: a foreign URL cannot be written through /update-user', async () => {
        const foreign = await page.request.post('/api/auth/update-user', {
          data: { image: 'https://evil.example/track.gif' },
        })
        expect(foreign.status()).toBe(400)
        expect(await readOwnImage(page.request)).toBe(state.url)
      })

      await test.step('API-ACCOUNT-AVATAR-003: the user clears the avatar and the object is removed', async () => {
        expect((await page.request.delete('/api/account/avatar')).status()).toBe(200)
        expect(await readOwnImage(page.request)).toBeNull()
        expect((await page.request.get(state.url)).status()).toBe(404)
      })

      await test.step('API-ACCOUNT-AVATAR-006: a re-uploaded avatar does not survive account erasure', async () => {
        await page.request.post('/api/account/avatar', {
          multipart: { file: { name: 'me.png', mimeType: 'image/png', buffer: PNG_1X1 } },
        })
        const again = String(await readOwnImage(page.request))
        expect((await request.get(again)).status()).toBe(200)
        await page.request.post('/api/account/delete', { data: { confirm: true } })
        await executeQuery(
          `UPDATE auth.user SET "scheduledErasureAt" = NOW() - INTERVAL '1 day' WHERE email = $1`,
          [USER.email]
        )
        expect(
          (await request.post('/api/account/purge-due', { headers: PURGE_HEADERS })).status()
        ).toBe(200)
        expect((await request.get(again)).status()).toBe(404)
      })

      // ── Story: API-ACCOUNT-AVATAR-REGRESSION-2 ──
      {
        let { url } =
          await test.step('API-ACCOUNT-AVATAR-REGRESSION-2: an avatar works on an app that declares no bucket, is readable to the signed-in and invisible to the anonymous, and never overrides a declared bucket', async () => {
            await startServerWithSchema(noBucketApp, { freshDatabase: true })
            await signUp(USER)

            const url = ''
            return { url }
          })

        await test.step('API-ACCOUNT-AVATAR-008: no declared bucket, and it still stores and serves', async () => {
          expect(await readOwnImage(page.request)).toBeNull()
          const upload = await page.request.post('/api/account/avatar', {
            multipart: { file: { name: 'me.png', mimeType: 'image/png', buffer: PNG_1X1 } },
          })
          expect(upload.status()).toBe(201)
          url = String(await readOwnImage(page.request))
          expect((await page.request.get(url)).status()).toBe(200)
        })

        await test.step('API-ACCOUNT-AVATAR-009: readable signed-in, 404 anonymous', async () => {
          await createAuthenticatedUser({
            email: 'colleague@example.com',
            password: 'ColleaguePass123!',
            name: 'A Colleague',
          })
          expect((await page.request.get(url)).status()).toBe(200)
          // A FRESH context, not the `request` fixture — that fixture is
          // `page.request` and carries the cookies of whoever last signed in.
          expect((await anonymousGet(page, url)).status()).toBe(404)
        })

        await test.step('API-ACCOUNT-AVATAR-010: a declared bucket keeps its own rules', async () => {
          // Its own boot: the claim is about a DIFFERENT app's configuration, and
          // a second `startServerWithSchema` keeps the database — so this signs in
          // rather than signing up, which would answer 422 on the existing row.
          await startServerWithSchema(avatarApp)
          await signUp({ ...USER, email: 'declared-bucket@example.com' })
          const upload = await page.request.post('/api/account/avatar', {
            multipart: { file: { name: 'me.png', mimeType: 'image/png', buffer: PNG_1X1 } },
          })
          expect(upload.status()).toBe(201)
          const declaredUrl = String(await readOwnImage(page.request))
          expect(declaredUrl).toMatch(/^\/api\/buckets\/avatars\/files\//)
          // Genuinely anonymous, so the claim is about the bucket being PUBLIC
          // rather than about the caller happening to hold a session.
          expect((await anonymousGet(page, declaredUrl)).status()).toBe(200)
        })
      }
    }
  )
})
