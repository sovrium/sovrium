/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { APIRequestContext, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for the roles a row-level rule does not narrow (`exemptRoles`)
 *
 * User Story: US-TABLES-PERMISSIONS-ROW-LEVEL-EXEMPT-ROLES
 * Source: docs/user-stories/as-developer/tables/permissions/row-level-exempt-roles.md
 * Schema: src/domain/models/app/tables/row-level-permissions.ts
 *
 * The blog of a bookbinding workshop: everyone reads the published posts, the
 * editors write the drafts.
 */

const BLOG_ID = 7

/** The blog, its read rule exempting `exemptRoles` (none when omitted). */
const blogApp = (
  options: {
    readonly exemptRoles?: readonly string[]
    readonly write?: boolean
  } = {}
) =>
  ({
    name: 'atelier-blog',
    auth: {
      strategies: [{ type: 'emailAndPassword' }],
      roles: [{ name: 'editor', level: 50 }],
    },
    tables: [
      {
        id: BLOG_ID,
        name: 'posts',
        fields: [
          { id: 1, name: 'title', type: 'single-line-text' },
          { id: 2, name: 'status', type: 'single-select', options: ['Draft', 'Published'] },
          { id: 3, name: 'author', type: 'single-line-text' },
        ],
        permissions: {
          read: 'all',
          update: ['editor', 'member'],
        },
        rowLevelPermissions: {
          read: {
            when: { field: 'status', operator: 'eq', value: 'Published' },
            ...(options.exemptRoles === undefined ? {} : { exemptRoles: options.exemptRoles }),
          },
          ...(options.write === true
            ? ({
                write: {
                  when: { field: 'author', operator: 'eq', value: '$currentUser.email' },
                  exemptRoles: ['editor'],
                },
              } as const)
            : {}),
        },
      },
    ],
    pages: [
      {
        name: 'journal',
        path: '/journal',
        meta: { lang: 'en-US', title: 'Journal', description: 'The workshop journal' },
        components: [
          {
            type: 'list',
            props: { id: 'journal-posts' },
            dataSource: { table: 'posts' },
            listDisplay: { itemTemplate: { title: '$record.title' } },
          },
        ],
      },
    ],
  }) as const

const PUBLISHED = 'Sewing a coptic binding'
const DRAFT = 'Choosing a bookcloth (draft)'

const POSTS = `INSERT INTO posts (id, title, status, author) VALUES
  (1, '${PUBLISHED}', 'Published', 'jonah@atelier-blog.example'),
  (2, '${DRAFT}', 'Draft', 'jonah@atelier-blog.example')`

const JONAH = {
  name: 'Jonah Writer',
  email: 'jonah@atelier-blog.example',
  password: 'Jonah-Blog-2026!',
} as const
const MAYA = {
  name: 'Maya Member',
  email: 'maya@atelier-blog.example',
  password: 'Maya-Blog-2026!',
} as const

/** Create `person`, give the account `role` (`null` leaves it without one) and sign it in. */
const signInWithRole = async (
  fixtures: {
    readonly createAuthenticatedUser: (data: {
      email: string
      password: string
      name: string
    }) => Promise<{ readonly user: { readonly id: string } }>
    readonly executeQuery: ExecuteQueryFn
    readonly signIn: (data: { email: string; password: string }) => Promise<unknown>
  },
  person: { readonly name: string; readonly email: string; readonly password: string },
  role: string | null
): Promise<string> => {
  const { user } = await fixtures.createAuthenticatedUser(person)
  await fixtures.executeQuery('UPDATE auth."user" SET role = $1 WHERE id = $2', [role, user.id])
  await fixtures.signIn({ email: person.email, password: person.password })
  return user.id
}

/** The titles a records list answers `request` with. */
const listedTitles = async (request: APIRequestContext): Promise<readonly string[]> => {
  const response = await request.get('/api/tables/posts/records')
  expect(response.status()).toBe(200)
  const body = (await response.json()) as {
    readonly records: ReadonlyArray<{ readonly fields: { readonly title?: string } }>
  }
  return body.records.map((record) => record.fields.title ?? '')
}

/** A request context with an empty cookie jar on the running server. */
const visitorContext = async (
  page: Page,
  playwright: { request: { newContext: (o: { baseURL: string }) => Promise<APIRequestContext> } }
) => {
  await page.goto('/')
  return playwright.request.newContext({ baseURL: new URL(page.url()).origin })
}

test.describe('US-TABLES-PERMISSIONS-ROW-LEVEL-EXEMPT-ROLES: Roles a row rule does not narrow', () => {
  test(
    'APP-TABLES-ROW-LEVEL-EXEMPT-ROLES-001: an exempt editor lists and opens the drafts, while a member and a signed-out visitor list the published posts only and are answered 404 for a draft',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      page,
      playwright,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedUser,
      signIn,
    }) => {
      // GIVEN: the blog whose read rule shows published posts and exempts editors
      await startServerWithSchema(blogApp({ exemptRoles: ['editor'] }))
      await executeQuery(POSTS)
      const visitor = await visitorContext(page, playwright)

      // WHEN / THEN: a signed-out visitor lists the published post only, and
      // the draft is answered as a missing record
      expect(await listedTitles(visitor)).toEqual([PUBLISHED])
      expect((await visitor.get('/api/tables/posts/records/2')).status()).toBe(404)

      // WHEN / THEN: Maya, a member, reads the same
      await signInWithRole({ createAuthenticatedUser, executeQuery, signIn }, MAYA, 'member')
      expect(await listedTitles(page.request)).toEqual([PUBLISHED])
      expect((await page.request.get('/api/tables/posts/records/2')).status()).toBe(404)
      await page.request.post('/api/auth/sign-out')

      // WHEN: Jonah, an editor, lists the posts and opens the draft
      await signInWithRole({ createAuthenticatedUser, executeQuery, signIn }, JONAH, 'editor')
      const titles = await listedTitles(page.request)
      const draft = await page.request.get('/api/tables/posts/records/2')

      // THEN: he reads both, and the draft whole
      expect([...titles].sort()).toEqual([DRAFT, PUBLISHED].sort())
      expect(draft.status()).toBe(200)
      expect(JSON.stringify(await draft.json())).toContain(DRAFT)
      await visitor.dispose()
    }
  )

  test(
    'APP-TABLES-ROW-LEVEL-EXEMPT-ROLES-002: the exemption holds on the other doors the rule holds on: a count, the CSV export and a page data source give the editor the drafts and the member none',
    { tag: ['@spec', '@domain:tables'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser, signIn }) => {
      // GIVEN: the blog exempting editors, and Maya, a member
      await startServerWithSchema(blogApp({ exemptRoles: ['editor'] }))
      await executeQuery(POSTS)
      const doors = async () => {
        const count = await page.request.get(`/api/tables/posts/aggregate`)
        expect(count.status()).toBe(200)
        const csv = await page.request.get(`/api/tables/${BLOG_ID}/export`)
        expect(csv.status()).toBe(200)
        await page.goto('/journal')
        await expect(page.getByText(PUBLISHED)).toBeVisible()
        return {
          count: Number(
            ((await count.json()) as { readonly aggregations: { readonly count: number } })
              .aggregations.count
          ),
          csv: await csv.text(),
          pageShowsDraft: (await page.getByText(DRAFT).count()) > 0,
        }
      }

      // WHEN: Maya reaches the blog through each door
      await signInWithRole({ createAuthenticatedUser, executeQuery, signIn }, MAYA, 'member')
      const asMember = await doors()

      // THEN: none of them gives her the draft
      expect(asMember.count).toBe(1)
      expect(asMember.csv).toContain(PUBLISHED)
      expect(asMember.csv).not.toContain(DRAFT)
      expect(asMember.pageShowsDraft).toBe(false)
      await page.request.post('/api/auth/sign-out')

      // WHEN: Jonah, an editor, does the same
      await signInWithRole({ createAuthenticatedUser, executeQuery, signIn }, JONAH, 'editor')
      const asEditor = await doors()

      // THEN: each gives him the draft too
      expect(asEditor.count).toBe(2)
      expect(asEditor.csv).toContain(DRAFT)
      expect(asEditor.pageShowsDraft).toBe(true)
    }
  )

  test(
    'APP-TABLES-ROW-LEVEL-EXEMPT-ROLES-003: an editor turned member reads no draft from her next request, and an account whose role is missing or no longer declared is narrowed like a member',
    { tag: ['@spec', '@domain:tables'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser, signIn }) => {
      // GIVEN: Jonah, an editor, reading the draft
      await startServerWithSchema(blogApp({ exemptRoles: ['editor'] }))
      await executeQuery(POSTS)
      const jonahId = await signInWithRole(
        { createAuthenticatedUser, executeQuery, signIn },
        JONAH,
        'editor'
      )
      expect(await listedTitles(page.request)).toContain(DRAFT)

      // WHEN: his role becomes member, and he stays signed in
      await executeQuery(`UPDATE auth."user" SET role = 'member' WHERE id = $1`, [jonahId])

      // THEN: his very next request reads no draft
      expect(await listedTitles(page.request)).toEqual([PUBLISHED])
      expect((await page.request.get('/api/tables/posts/records/2')).status()).toBe(404)

      // WHEN / THEN: with no role at all, or a role the app does not declare,
      // he is narrowed like any member
      for (const role of [null, 'chief-editor']) {
        await executeQuery('UPDATE auth."user" SET role = $1 WHERE id = $2', [role, jonahId])
        expect(await listedTitles(page.request), String(role)).not.toContain(DRAFT)
        expect((await page.request.get('/api/tables/posts/records/2')).status(), String(role)).toBe(
          404
        )
      }

      // CONTROL: editor again, the draft is back
      await executeQuery(`UPDATE auth."user" SET role = 'editor' WHERE id = $1`, [jonahId])
      expect(await listedTitles(page.request)).toContain(DRAFT)
    }
  )

  test(
    'APP-TABLES-ROW-LEVEL-EXEMPT-ROLES-004: an exemption on the write rule lets an editor change a post another member owns while that member changes only her own, and an exempt role the table does not grant an operation is still refused it',
    { tag: ['@spec', '@domain:tables'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser, signIn }) => {
      // GIVEN: the blog whose write rule lets an author change her own posts
      // and exempts editors, with one post by Maya and one by Jonah
      await startServerWithSchema(blogApp({ exemptRoles: ['editor'], write: true }))
      await executeQuery(`INSERT INTO posts (id, title, status, author) VALUES
        (1, '${PUBLISHED}', 'Published', '${JONAH.email}'),
        (3, 'Paring leather', 'Published', '${MAYA.email}')`)
      const retitle = (id: number, title: string) =>
        page.request.patch(`/api/tables/posts/records/${id}`, { data: { fields: { title } } })

      // WHEN: Maya, a member, retitles her own post and Jonah's
      await signInWithRole({ createAuthenticatedUser, executeQuery, signIn }, MAYA, 'member')
      const own = await retitle(3, 'Paring leather, revised')
      const others = await retitle(1, 'Sewing a coptic binding, by Maya')

      // THEN: her own is changed, Jonah's is answered as a missing record and unchanged
      expect(own.status()).toBe(200)
      expect(others.status()).toBe(404)
      await page.request.post('/api/auth/sign-out')

      // WHEN: Jonah, an editor, retitles Maya's post
      await signInWithRole({ createAuthenticatedUser, executeQuery, signIn }, JONAH, 'editor')
      const byEditor = await retitle(3, 'Paring leather, edited')

      // THEN: the exemption lets him
      expect(byEditor.status()).toBe(200)
      const titles = await executeQuery('SELECT id, title FROM posts ORDER BY id')
      expect(titles.rows).toEqual([
        { id: 1, title: PUBLISHED },
        { id: 3, title: 'Paring leather, edited' },
      ])

      // AND: deleting is still refused him, since the table grants it to no editor
      expect((await page.request.delete('/api/tables/posts/records/3')).status()).toBe(404)
      expect(
        (await executeQuery('SELECT count(*)::int AS n FROM posts WHERE deleted_at IS NULL')).rows
      ).toEqual([{ n: 2 }])
    }
  )

  test(
    'APP-TABLES-ROW-LEVEL-EXEMPT-ROLES-005: an empty list, an undeclared role, all or authenticated in exemptRoles refuse to start and name it, while a list of declared roles starts',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: the blog, booted with each list of exempt roles
      const refusalOf = (exemptRoles: readonly string[]) =>
        startServerWithSchema(blogApp({ exemptRoles }), { mode: 'spawn' }).then(
          () => undefined,
          (error: unknown) => (error instanceof Error ? error.message : String(error))
        )

      // WHEN: each invalid list is booted
      // THEN: it refuses to start, naming what is wrong
      expect(await refusalOf([])).toContain('lists no role')
      const undeclared = await refusalOf(['chief-editor'])
      expect(undeclared).toContain('chief-editor')
      expect(undeclared).toMatch(/not declare|undeclared|unknown role/i)
      expect(await refusalOf(['all'])).toContain('"all"')
      expect(await refusalOf(['authenticated'])).toContain('"authenticated"')

      // CONTROL: declared roles start
      await startServerWithSchema(blogApp({ exemptRoles: ['editor', 'member'] }))
    }
  )

  test(
    'APP-TABLES-ROW-LEVEL-EXEMPT-ROLES-REGRESSION: an editor reads and changes the drafts on every door while a member and a visitor read the published posts only',
    { tag: '@regression' },
    async ({
      page,
      playwright,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedUser,
      signIn,
    }) => {
      // GIVEN: one blog serving every step below that shares its config
      await startServerWithSchema(blogApp({ exemptRoles: ['editor'] }))
      await executeQuery(POSTS)

      await test.step('APP-TABLES-ROW-LEVEL-EXEMPT-ROLES-001: a visitor and a member read the published post only', async () => {
        const visitor = await visitorContext(page, playwright)
        expect(await listedTitles(visitor)).toEqual([PUBLISHED])
        expect((await visitor.get('/api/tables/posts/records/2')).status()).toBe(404)
        await visitor.dispose()
        await signInWithRole({ createAuthenticatedUser, executeQuery, signIn }, MAYA, 'member')
        expect(await listedTitles(page.request)).toEqual([PUBLISHED])
        await page.request.post('/api/auth/sign-out')
      })

      const jonahId = await signInWithRole(
        { createAuthenticatedUser, executeQuery, signIn },
        JONAH,
        'editor'
      )

      await test.step('APP-TABLES-ROW-LEVEL-EXEMPT-ROLES-002: the count and the export give the editor the draft', async () => {
        const count = await page.request.get('/api/tables/posts/aggregate')
        expect(
          Number(((await count.json()) as { aggregations: { count: number } }).aggregations.count)
        ).toBe(2)
        expect(await (await page.request.get(`/api/tables/${BLOG_ID}/export`)).text()).toContain(
          DRAFT
        )
      })

      await test.step('APP-TABLES-ROW-LEVEL-EXEMPT-ROLES-003: a role change takes effect on the next request', async () => {
        await executeQuery(`UPDATE auth."user" SET role = 'member' WHERE id = $1`, [jonahId])
        expect(await listedTitles(page.request)).toEqual([PUBLISHED])
        await executeQuery(`UPDATE auth."user" SET role = 'editor' WHERE id = $1`, [jonahId])
      })

      await test.step('APP-TABLES-ROW-LEVEL-EXEMPT-ROLES-005: an undeclared role refuses to start', async () => {
        const refusal = await startServerWithSchema(blogApp({ exemptRoles: ['chief-editor'] }), {
          mode: 'spawn',
          freshDatabase: true,
        }).then(
          () => undefined,
          (error: unknown) => (error instanceof Error ? error.message : String(error))
        )
        expect(refusal).toContain('chief-editor')
      })

      await test.step('APP-TABLES-ROW-LEVEL-EXEMPT-ROLES-004: the write exemption lets the editor change a member post', async () => {
        await startServerWithSchema(blogApp({ exemptRoles: ['editor'], write: true }), {
          freshDatabase: true,
        })
        await executeQuery(
          `INSERT INTO posts (id, title, status, author) VALUES (3, 'Paring leather', 'Published', '${MAYA.email}')`
        )
        await signInWithRole({ createAuthenticatedUser, executeQuery, signIn }, JONAH, 'editor')
        const edited = await page.request.patch('/api/tables/posts/records/3', {
          data: { fields: { title: 'Paring leather, edited' } },
        })
        expect(edited.status()).toBe(200)
      })
    }
  )
})
