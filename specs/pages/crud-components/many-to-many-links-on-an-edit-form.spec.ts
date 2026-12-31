/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { waitForIslandReady } from '@/specs/fixtures/island'
import type { ExecuteQueryFn } from '@/specs/fixtures'
import type { Page, Response } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for a many-to-many field on an edit form
 *
 * Source: docs/user-stories/as-developer/pages/crud-components.md
 * User Story: US-PAGES-CRUD-COMPONENTS-007
 *
 * The blog's edit desk of `update-record-form.spec.ts` (APP-PAGES-CRUD-055),
 * whose tags column here leaves `allowMultiple` unwritten. These criteria have
 * their own story, and so their own file, because the update-form story holds
 * the 50 criteria a story may carry.
 */

/** The blog's edit desk: title, author (many-to-one) and tags (many-to-many, no `allowMultiple`). */
const inferredTagsDesk = () => ({
  name: 'field-notes',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
  tables: [
    {
      id: 2,
      name: 'authors',
      fields: [{ id: 1, name: 'name', type: 'single-line-text' as const, required: true }],
      permissions: { read: 'all' as const },
    },
    {
      id: 3,
      name: 'tags',
      fields: [{ id: 1, name: 'name', type: 'single-line-text' as const, required: true }],
      permissions: { read: 'all' as const },
    },
    {
      id: 1,
      name: 'posts',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
        {
          id: 8,
          name: 'author',
          type: 'relationship' as const,
          relatedTable: 'authors',
          relationType: 'many-to-one' as const,
          displayField: 'name',
        },
        {
          id: 9,
          name: 'tags',
          type: 'relationship' as const,
          relatedTable: 'tags',
          relationType: 'many-to-many' as const,
          displayField: 'name',
          reciprocalField: 'posts',
          maxLinked: 5,
        },
      ],
      permissions: { read: 'all' as const, create: ['admin'], update: ['admin'] },
    },
  ],
  pages: [
    {
      name: 'admin-post-edit',
      path: '/admin/posts/:id/edit',
      access: { require: ['admin'] },
      meta: { lang: 'en-US', title: 'Edit post', description: 'Edit a post' },
      components: [
        {
          type: 'form' as const,
          dataSource: { table: 'posts', mode: 'single' as const, param: 'id' },
          fields: [
            { field: 'title', label: 'Title' },
            { field: 'author', label: 'Author' },
            { field: 'tags', label: 'Tags' },
          ],
          action: {
            type: 'crud' as const,
            operation: 'update' as const,
            table: 'posts',
            submitLabel: 'Save',
          },
        },
      ],
    },
  ],
})

/**
 * The same desk, on a posts table that also records who changed a post and when,
 * and holds each title unique. Writing a post's links re-stamps `updated_by`, so
 * it moves the post's version: a save made of two writes would conflict with its
 * own first half.
 *
 * Its form announces the save with a toast and moves on to the posts list, so it
 * saves through the script (the records API) rather than by a native post.
 */
const auditedTagsDesk = () => {
  const desk = inferredTagsDesk()
  return {
    ...desk,
    tables: desk.tables.map((table) =>
      table.name !== 'posts'
        ? table
        : {
            ...table,
            fields: [
              {
                id: 1,
                name: 'title',
                type: 'single-line-text' as const,
                required: true,
                unique: true,
              },
              ...table.fields.slice(1),
              { id: 10, name: 'updated_at', type: 'updated-at' as const },
              { id: 11, name: 'updated_by', type: 'updated-by' as const },
            ],
          }
    ),
    pages: desk.pages.map((editPage) => ({
      ...editPage,
      components: editPage.components.map((form) => ({
        ...form,
        action: {
          ...form.action,
          onSuccess: {
            toast: { message: 'Post saved', variant: 'success' as const },
            navigate: '/admin/posts',
          },
          onError: { toast: { message: 'The post could not be saved', variant: 'error' as const } },
        },
      })),
    })),
  }
}

/**
 * The audited desk with its posts listed on `/admin/posts`, where clicking a post
 * opens a quick-edit sheet holding the same edit form. The sheet's form is filled
 * from the row the grid read, which carries the post's version, so its save
 * declares that version: a save made of two writes, the first moving the version,
 * would be refused by its own second half.
 */
const quickEditTagsDesk = () => {
  const desk = auditedTagsDesk()
  return {
    ...desk,
    pages: [
      ...desk.pages,
      {
        name: 'admin-posts',
        path: '/admin/posts',
        access: { require: ['admin'] },
        meta: { lang: 'en-US', title: 'Posts', description: 'Every post' },
        components: [
          {
            type: 'table' as const,
            dataSource: { table: 'posts' },
            columns: [{ field: 'title', label: 'Title' }],
            onRowClick: { action: 'openSheet' as const, component: 'post-quick-edit' },
          },
          {
            type: 'sheet' as const,
            id: 'post-quick-edit',
            props: { width: 600, position: 'right' },
            children: [
              {
                type: 'form' as const,
                dataSource: { table: 'posts', mode: 'single' as const, param: 'id' },
                fields: [
                  { field: 'title', label: 'Title' },
                  { field: 'tags', label: 'Tags' },
                ],
                action: {
                  type: 'crud' as const,
                  operation: 'update' as const,
                  table: 'posts',
                  submitLabel: 'Save',
                },
              },
            ],
          },
        ],
      },
    ],
  }
}

/** Every answer the post's own record address gave to a PATCH, by status. */
function watchPostPatches(page: Page): number[] {
  const statuses: number[] = []
  page.on('response', (response) => {
    const request = response.request()
    const { pathname } = new URL(response.url())
    if (request.method() === 'PATCH' && pathname === '/api/tables/posts/records/1') {
      statuses.push(response.status())
    }
  })
  return statuses
}

/** The authors, four tags, and a post by Mireille. */
const DESK_ROWS = [
  "INSERT INTO authors (id, name) VALUES (1, 'Mireille Baptiste'), (2, 'Jonas Richter')",
  "INSERT INTO tags (id, name) VALUES (1, 'Engineering'), (2, 'Self-hosting'), (3, 'Databases'), (4, 'Release notes')",
  "INSERT INTO posts (id, title, author) VALUES (1, 'The first five minutes', 1)",
]

/** The ids of the tags the post links to, as the records API reads them. */
async function tagIdsOfPost(page: Page): Promise<readonly string[]> {
  const response = await page.request.get('/api/tables/posts/records/1')
  const { fields } = (await response.json()) as { fields: { tags?: unknown } }
  const tags = Array.isArray(fields.tags) ? fields.tags : []
  return tags.map((tag: unknown) =>
    String(typeof tag === 'object' && tag !== null && 'id' in tag ? tag.id : tag)
  )
}

/**
 * Whether a response answers a write to the post: any request to its record
 * address that is not a read, by script (`PATCH …/records/1`) or posted
 * natively (`POST …/records/1/update`). It names the outcome, the post being
 * written, rather than the verb a save happens to use.
 */
const isWriteToPost = (response: Response): boolean =>
  response.request().method() !== 'GET' &&
  /^\/api\/tables\/posts\/records\/1(\/update)?$/.test(new URL(response.url()).pathname)

/** Press Save and wait for the post's write to be answered; it must be accepted. */
async function saveThePost(page: Page): Promise<void> {
  const saved = page.waitForResponse(isWriteToPost)
  await page.getByRole('button', { name: 'Save' }).click()
  expect((await saved).status()).toBeLessThan(400)
}

/** Open the desk on the post, tagged Engineering, Self-hosting and Databases. */
async function openTaggedDesk(page: Page, executeQuery: ExecuteQueryFn): Promise<void> {
  await executeQuery(DESK_ROWS)
  const tagged = await page.request.patch('/api/tables/posts/records/1', {
    data: { fields: { tags: [1, 2, 3] } },
  })
  expect(tagged.ok(), await tagged.text()).toBe(true)
  expect([...(await tagIdsOfPost(page))].sort()).toEqual(['1', '2', '3'])
  await page.goto('/admin/posts/1/edit')
  await waitForIslandReady(page)
  await expect(page.getByLabel('Title')).toHaveValue('The first five minutes')
}

/**
 * The blog's edit desk saving through the script: its form announces the save
 * with a toast and moves on to the posts list, so the save is a PATCH of the
 * records API rather than a native post. Its posts also list their co-authors —
 * a second many-to-many field — and record neither when nor by whom they were
 * changed, so a write that only links a record leaves the post's version where
 * it was: no version token can tell the editor it happened.
 */
const scriptedTagsDesk = () => {
  const desk = inferredTagsDesk()
  return {
    ...desk,
    tables: desk.tables.map((table) =>
      table.name !== 'posts'
        ? table
        : {
            ...table,
            fields: [
              ...table.fields,
              {
                id: 12,
                name: 'co_authors',
                type: 'relationship' as const,
                relatedTable: 'authors',
                relationType: 'many-to-many' as const,
                displayField: 'name',
                reciprocalField: 'co_authored_posts',
              },
            ],
          }
    ),
    pages: [
      ...desk.pages.map((editPage) => ({
        ...editPage,
        components: editPage.components.map((form) => ({
          ...form,
          fields: [...form.fields, { field: 'co_authors', label: 'Co-authors' }],
          action: {
            ...form.action,
            onSuccess: {
              toast: { message: 'Post saved', variant: 'success' as const },
              navigate: '/admin/posts',
            },
          },
        })),
      })),
      {
        name: 'admin-post-desk',
        path: '/admin/posts/:id/desk',
        access: { require: ['admin'] },
        meta: { lang: 'en-US', title: 'Post desk', description: 'A post, saved as it is edited' },
        components: [
          {
            type: 'form' as const,
            dataSource: { table: 'posts', mode: 'single' as const, param: 'id' },
            fields: [
              { field: 'title', label: 'Title' },
              { field: 'tags', label: 'Tags' },
              { field: 'co_authors', label: 'Co-authors' },
            ],
            action: {
              type: 'crud' as const,
              operation: 'update' as const,
              table: 'posts',
              submitLabel: 'Save',
            },
            autoSave: { saveMode: 'auto' as const },
          },
        ],
      },
      {
        name: 'admin-posts',
        path: '/admin/posts',
        access: { require: ['admin'] },
        meta: { lang: 'en-US', title: 'Posts', description: 'Every post' },
        components: [
          {
            type: 'table' as const,
            dataSource: { table: 'posts' },
            columns: [{ field: 'title', label: 'Title' }],
          },
        ],
      },
    ],
  }
}

/** The ids a link list the records API answered names, sorted. */
const linkedIds = (list: unknown): readonly string[] =>
  (Array.isArray(list) ? list : [])
    .map((link: unknown) =>
      String(typeof link === 'object' && link !== null && 'id' in link ? link.id : link)
    )
    .toSorted()

/** The post's tags and co-authors as the records API reads them, each a sorted list of ids. */
async function linksOfPost(
  page: Page
): Promise<{ readonly tags: readonly string[]; readonly coAuthors: readonly string[] }> {
  const response = await page.request.get('/api/tables/posts/records/1')
  const { fields } = (await response.json()) as {
    fields: { tags?: unknown; co_authors?: unknown }
  }
  return { tags: linkedIds(fields.tags), coAuthors: linkedIds(fields.co_authors) }
}

/**
 * Open the scripted desk on the post, tagged Engineering, Self-hosting and
 * Databases and co-written by Jonas Richter and Aïcha Benali — on its edit form,
 * or on `path`, such as the desk's form that saves as it is edited.
 */
async function openScriptedDesk(
  page: Page,
  executeQuery: ExecuteQueryFn,
  path = '/admin/posts/1/edit'
): Promise<void> {
  await executeQuery(DESK_ROWS)
  await executeQuery("INSERT INTO authors (id, name) VALUES (3, 'Aïcha Benali')")
  const linked = await page.request.patch('/api/tables/posts/records/1', {
    data: { fields: { tags: [1, 2, 3], co_authors: [2, 3] } },
  })
  expect(linked.ok(), await linked.text()).toBe(true)
  expect(await linksOfPost(page)).toEqual({ tags: ['1', '2', '3'], coAuthors: ['2', '3'] })
  await page.goto(path)
  await waitForIslandReady(page)
  await expect(page.getByLabel('Title')).toHaveValue('The first five minutes')
  await expect(page.locator('form').getByRole('button', { name: /^Remove / })).toHaveCount(5)
}

/**
 * A write made elsewhere while the editor has the post open — another editor,
 * another tab: it links the post to Release notes through the records API,
 * adding that one link and touching nothing else.
 */
async function linkReleaseNotesMeanwhile(page: Page): Promise<void> {
  const linked = await page.request.patch('/api/tables/posts/records/1', {
    data: { fields: { tags: [4] } },
  })
  expect(linked.ok(), await linked.text()).toBe(true)
  expect((await linksOfPost(page)).tags).toEqual(['1', '2', '3', '4'])
}

/** What the next PATCH of the post's own record address sends: its fields and its link-list mode. */
async function nextPostPatch(page: Page): Promise<{
  readonly fields: Readonly<Record<string, unknown>>
  readonly linkLists: unknown
}> {
  const request = await page.waitForRequest(
    (sent) =>
      sent.method() === 'PATCH' && new URL(sent.url()).pathname === '/api/tables/posts/records/1'
  )
  const body = request.postDataJSON() as {
    readonly fields?: Readonly<Record<string, unknown>>
    readonly linkLists?: unknown
  }
  return { fields: body.fields ?? {}, linkLists: body.linkLists }
}

// ============================================================================
// A many-to-many field that does not say `allowMultiple`
//
// A many-to-many relationship holds several links whether or not its column writes `allowMultiple:
// true` — the schema defaults it to true for that relation type. The edit form reads that default,
// so a column without the flag is drawn as the many-value picker, never as a text box holding the
// stored link list.
// ============================================================================

test.describe('US-PAGES-CRUD-COMPONENTS-007: Many-to-Many Links on an Edit Form', () => {
  test(
    'APP-PAGES-CRUD-094: an edit form draws a many-to-many field that does not declare allowMultiple as the multi-value picker, each link by name and counted against its ceiling, and asks for no record by its stored text',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the editor on a post tagged three times, whose tags column is a
      // many-to-many relationship with a ceiling of five and no allowMultiple
      await startServerWithSchema(inferredTagsDesk())
      await createAuthenticatedAdmin()
      const recordReads: string[] = []
      page.on('request', (request) => {
        const { pathname } = new URL(request.url())
        if (pathname.startsWith('/api/tables/tags/records/')) recordReads.push(pathname)
      })
      const missing: string[] = []
      page.on('response', (response) => {
        if (response.status() === 404) missing.push(new URL(response.url()).pathname)
      })

      // WHEN: they open the post's edit page
      await openTaggedDesk(page, executeQuery)

      // THEN: the Tags control counts the three links against the ceiling...
      const form = page.locator('form')
      await expect(form.getByText('3 of 5 linked')).toBeVisible()

      // ...and shows each linked tag by its name, removable
      for (const name of ['Engineering', 'Self-hosting', 'Databases']) {
        await expect(form.getByRole('button', { name: `Remove ${name}` })).toBeVisible()
      }
      await expect(form.getByRole('button', { name: /^Remove / })).toHaveCount(3)

      // AND: the control never holds the stored list as text
      await expect(page.getByRole('combobox', { name: 'Tags' })).not.toHaveValue(/\[/)

      // AND: no record was asked for by a fragment of that text, and nothing 404'd
      for (const path of recordReads) expect(decodeURIComponent(path)).not.toMatch(/["[\]]/)
      expect(missing).toEqual([])

      // AND (control): the many-to-one Author beside it still reads the linked name
      await expect(page.getByRole('combobox', { name: 'Author' })).toHaveValue('Mireille Baptiste')
    }
  )

  test(
    'APP-PAGES-CRUD-095: removing one link from that picker and saving keeps only the links that remain',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the editor on the post tagged Engineering, Self-hosting and Databases
      await startServerWithSchema(inferredTagsDesk())
      await createAuthenticatedAdmin()
      await openTaggedDesk(page, executeQuery)

      // WHEN: they remove Self-hosting and press Save
      const form = page.locator('form')
      await form.getByRole('button', { name: 'Remove Self-hosting' }).click()
      await expect(form.getByText('2 of 5 linked')).toBeVisible()
      await saveThePost(page)

      // THEN: the post links only Engineering and Databases
      await expect.poll(async () => [...(await tagIdsOfPost(page))].sort()).toEqual(['1', '3'])
    }
  )

  test(
    'APP-PAGES-CRUD-096: adding a link in that picker and saving keeps the links it held and gains the new one',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the editor on the post tagged Engineering, Self-hosting and Databases
      await startServerWithSchema(inferredTagsDesk())
      await createAuthenticatedAdmin()
      await openTaggedDesk(page, executeQuery)

      // WHEN: they add Release notes and press Save
      const tagControl = page.getByRole('combobox', { name: 'Tags' })
      await tagControl.click()
      await page.getByRole('option', { name: 'Release notes' }).click()
      const form = page.locator('form')
      await expect(form.getByText('4 of 5 linked')).toBeVisible()
      await saveThePost(page)

      // THEN: the post links all four tags
      await expect
        .poll(async () => [...(await tagIdsOfPost(page))].sort())
        .toEqual(['1', '2', '3', '4'])
    }
  )

  test(
    'APP-PAGES-CRUD-097: on a table that records who changed a post, removing a link in the quick-edit sheet and saving answers no conflict and keeps the links that remain',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the editor on the posts list, the post tagged Engineering,
      // Self-hosting and Databases, in a posts table that stamps updated_by on
      // every write
      await startServerWithSchema(quickEditTagsDesk())
      await createAuthenticatedAdmin()
      await openTaggedDesk(page, executeQuery)
      await page.goto('/admin/posts')
      const patches = watchPostPatches(page)

      // WHEN: they open the post in the quick-edit sheet, remove Self-hosting
      // and press Save
      await page.getByRole('row', { name: /The first five minutes/ }).click()
      const sheet = page.getByRole('dialog')
      await expect(sheet.getByLabel('Title')).toHaveValue('The first five minutes')
      await sheet.getByRole('button', { name: 'Remove Self-hosting' }).click()
      await expect(sheet.getByText('2 of 5 linked')).toBeVisible()
      await sheet.getByRole('button', { name: 'Save' }).click()

      // THEN: the post links only Engineering and Databases
      await expect.poll(async () => [...(await tagIdsOfPost(page))].sort()).toEqual(['1', '3'])

      // AND: every write the save made was applied, none refused as a conflict
      expect(patches.length).toBeGreaterThan(0)
      expect(patches).not.toContain(409)
      expect(patches.every((status) => status === 200)).toBe(true)
    }
  )

  test(
    'APP-PAGES-CRUD-098: a save the server refuses after a link was removed leaves the post with every link it had',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the editor on "The first five minutes", tagged Engineering,
      // Self-hosting and Databases, and another post already titled
      // "Release checklist" — titles are unique
      await startServerWithSchema(quickEditTagsDesk())
      await createAuthenticatedAdmin()
      await openTaggedDesk(page, executeQuery)
      await executeQuery("INSERT INTO posts (id, title, author) VALUES (2, 'Release checklist', 2)")
      const patches = watchPostPatches(page)

      // WHEN: they remove Self-hosting, retitle the post "Release checklist"
      // and press Save
      const form = page.locator('form')
      await form.getByRole('button', { name: 'Remove Self-hosting' }).click()
      await expect(form.getByText('2 of 5 linked')).toBeVisible()
      await page.getByLabel('Title').fill('Release checklist')
      await page.getByRole('button', { name: 'Save' }).click()

      // THEN: the server refuses the save, the title being taken
      await expect.poll(() => patches.some((status) => status >= 400)).toBe(true)

      // AND: the post keeps its title and all three tags, Self-hosting included
      const { rows } = await executeQuery('SELECT title FROM posts WHERE id = 1')
      expect(rows[0]?.title).toBe('The first five minutes')
      expect([...(await tagIdsOfPost(page))].sort()).toEqual(['1', '2', '3'])

      // AND (control): with a title of its own the same removal saves
      await page.getByLabel('Title').fill('The first five minutes, revised')
      await page.getByRole('button', { name: 'Save' }).click()
      await expect.poll(async () => [...(await tagIdsOfPost(page))].sort()).toEqual(['1', '3'])
    }
  )

  // ==========================================================================
  // A save sends only the link lists the editor changed
  //
  // Each link list a save sends REPLACES the record's links. Sent whole, an untouched list would
  // rewrite the links the editor had loaded: a link another editor made meanwhile would be taken
  // off by a save that never touched it — and, when that write leaves the record's version where it
  // is, no conflict could say so.
  // ==========================================================================

  test(
    'APP-PAGES-CRUD-099: an edit form saving through the script leaves a link list the editor did not touch out of the save, so a link made meanwhile survives it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the editor on the post's edit form, which saves through the
      // script — the post tagged Engineering, Self-hosting and Databases
      await startServerWithSchema(scriptedTagsDesk())
      await createAuthenticatedAdmin()
      await openScriptedDesk(page, executeQuery)

      // AND: while the form is open, the post is linked to Release notes
      // elsewhere — a write that leaves its version where it was
      await linkReleaseNotesMeanwhile(page)

      // WHEN: the editor changes only the title and presses Save
      await page.getByLabel('Title').fill('The first five minutes, revised')
      const sent = nextPostPatch(page)
      await page.getByRole('button', { name: 'Save' }).click()

      // THEN: the save sends the title and no link list
      const { fields } = await sent
      expect(fields['title']).toBe('The first five minutes, revised')
      expect(fields).not.toHaveProperty('tags')
      expect(fields).not.toHaveProperty('co_authors')

      // AND: the title is saved, and the post keeps every tag, Release notes included
      await expect
        .poll(async () => {
          const { rows } = await executeQuery('SELECT title FROM posts WHERE id = 1')
          return rows[0]?.title
        })
        .toBe('The first five minutes, revised')
      expect(await linksOfPost(page)).toEqual({
        tags: ['1', '2', '3', '4'],
        coAuthors: ['2', '3'],
      })
    }
  )

  test(
    'APP-PAGES-CRUD-100: a link list the editor did change is still sent as the whole set kept, so the removal applies, while a link made meanwhile on an untouched list survives',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the editor on the post's scripted edit form, the post co-written
      // by Jonas Richter and Aïcha Benali and tagged three times
      await startServerWithSchema(scriptedTagsDesk())
      await createAuthenticatedAdmin()
      await openScriptedDesk(page, executeQuery)

      // AND: while the form is open, the post is linked to Release notes elsewhere
      await linkReleaseNotesMeanwhile(page)

      // WHEN: the editor removes Jonas Richter from the co-authors and presses Save
      const form = page.locator('form')
      await form.getByRole('button', { name: 'Remove Jonas Richter' }).click()
      await expect(form.getByRole('button', { name: 'Remove Jonas Richter' })).toHaveCount(0)
      const sent = nextPostPatch(page)
      await page.getByRole('button', { name: 'Save' }).click()

      // THEN: the save sends the co-authors as the whole set kept, replacing
      // the post's co-authors, and leaves the untouched tags out
      const { fields, linkLists } = await sent
      expect(linkLists).toBe('replace')
      expect((fields['co_authors'] as readonly unknown[]).map(String)).toEqual(['3'])
      expect(fields).not.toHaveProperty('tags')

      // AND: the removal applies, and the tag linked meanwhile survives
      await expect.poll(async () => (await linksOfPost(page)).coAuthors).toEqual(['3'])
      expect((await linksOfPost(page)).tags).toEqual(['1', '2', '3', '4'])
    }
  )

  test(
    'APP-PAGES-CRUD-101: the plain edit form, with no notice and no move on success, leaves a link list the editor did not touch as it is, so a link made meanwhile survives the save',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the editor on the post's plain edit form (no success notice, no
      // move), which saves in place — the post tagged Engineering,
      // Self-hosting and Databases. The same form without JavaScript is
      // APP-PAGES-CRUD-130.
      await startServerWithSchema(inferredTagsDesk())
      await createAuthenticatedAdmin()
      await openTaggedDesk(page, executeQuery)

      // AND: while the form is open, the post is linked to Release notes elsewhere
      await linkReleaseNotesMeanwhile(page)

      // WHEN: the editor changes only the title and presses Save
      await page.getByLabel('Title').fill('The first five minutes, revised')
      await saveThePost(page)

      // THEN: the title is saved, and the post keeps every tag, Release notes included
      await expect
        .poll(async () => {
          const { rows } = await executeQuery('SELECT title FROM posts WHERE id = 1')
          return rows[0]?.title
        })
        .toBe('The first five minutes, revised')
      expect([...(await tagIdsOfPost(page))].sort()).toEqual(['1', '2', '3', '4'])

      // AND (control): a tag the editor removes in that form is still removed
      await page.goto('/admin/posts/1/edit')
      await waitForIslandReady(page)
      const form = page.locator('form')
      await form.getByRole('button', { name: 'Remove Self-hosting' }).click()
      await page.getByRole('button', { name: 'Save' }).click()
      await expect.poll(async () => [...(await tagIdsOfPost(page))].sort()).toEqual(['1', '3', '4'])
    }
  )

  test(
    'APP-PAGES-CRUD-102: an edit form that saves as it is edited leaves a link list the editor did not touch out of each save, so a link made meanwhile survives, and a list the editor changes is still saved',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the editor on the post's desk, a form that saves on its own
      // shortly after each change — the post tagged Engineering, Self-hosting
      // and Databases and co-written by Jonas Richter and Aïcha Benali
      await startServerWithSchema(scriptedTagsDesk())
      await createAuthenticatedAdmin()
      await openScriptedDesk(page, executeQuery, '/admin/posts/1/desk')

      // AND: while the desk is open, the post is linked to Release notes
      // elsewhere — a write that leaves its version where it was
      await linkReleaseNotesMeanwhile(page)

      // WHEN: the editor changes only the title, and the desk saves it on its own
      const titleSaved = nextPostPatch(page)
      await page.getByLabel('Title').fill('The first five minutes, revised')

      // THEN: the save sends the title and no link list
      const titleSave = await titleSaved
      expect(titleSave.fields['title']).toBe('The first five minutes, revised')
      expect(titleSave.fields).not.toHaveProperty('tags')
      expect(titleSave.fields).not.toHaveProperty('co_authors')

      // AND: the title is saved, and the post keeps every tag, Release notes included
      await expect
        .poll(async () => {
          const { rows } = await executeQuery('SELECT title FROM posts WHERE id = 1')
          return rows[0]?.title
        })
        .toBe('The first five minutes, revised')
      expect(await linksOfPost(page)).toEqual({
        tags: ['1', '2', '3', '4'],
        coAuthors: ['2', '3'],
      })

      // WHEN: the editor then removes Jonas Richter from the co-authors
      const coAuthorsSaved = nextPostPatch(page)
      await page.locator('form').getByRole('button', { name: 'Remove Jonas Richter' }).click()

      // THEN: the desk saves the co-authors on its own, as the whole set kept,
      // and still leaves the untouched tags out
      const coAuthorsSave = await coAuthorsSaved
      expect(coAuthorsSave.linkLists).toBe('replace')
      expect((coAuthorsSave.fields['co_authors'] as readonly unknown[]).map(String)).toEqual(['3'])
      expect(coAuthorsSave.fields).not.toHaveProperty('tags')

      // AND: the removal applies, and the tag linked meanwhile survives
      await expect.poll(async () => (await linksOfPost(page)).coAuthors).toEqual(['3'])
      expect((await linksOfPost(page)).tags).toEqual(['1', '2', '3', '4'])
    }
  )

  test(
    'APP-PAGES-CRUD-129: an edit form neither draws nor counts a link to a record in the trash, and a save that leaves the list untouched keeps that link, so restoring the record brings it back',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the post tagged Engineering, Self-hosting and Databases, and the
      // Self-hosting tag then moved to the trash
      await startServerWithSchema(inferredTagsDesk())
      await createAuthenticatedAdmin()
      await executeQuery(DESK_ROWS)
      const tagged = await page.request.patch('/api/tables/posts/records/1', {
        data: { fields: { tags: [1, 2, 3] } },
      })
      expect(tagged.ok(), await tagged.text()).toBe(true)
      const trashed = await page.request.delete('/api/tables/tags/records/2')
      expect(trashed.ok(), await trashed.text()).toBe(true)

      // WHEN: the editor opens the post's edit form
      await page.goto('/admin/posts/1/edit')
      await waitForIslandReady(page)
      await expect(page.getByLabel('Title')).toHaveValue('The first five minutes')

      // THEN: the picker draws and counts the two live tags only
      const form = page.locator('form')
      await expect(form.getByText('2 of 5 linked')).toBeVisible()
      for (const name of ['Engineering', 'Databases']) {
        await expect(form.getByRole('button', { name: `Remove ${name}` })).toBeVisible()
      }
      await expect(form.getByRole('button', { name: 'Remove Self-hosting' })).toHaveCount(0)
      await expect(form).not.toContainText('Self-hosting')

      // WHEN: the editor changes only the title and presses Save
      await page.getByLabel('Title').fill('The first five minutes, revised')
      await saveThePost(page)
      await expect
        .poll(async () => {
          const { rows } = await executeQuery('SELECT title FROM posts WHERE id = 1')
          return rows[0]?.title
        })
        .toBe('The first five minutes, revised')

      // AND: the trashed tag is restored
      const restored = await page.request.post('/api/tables/tags/records/2/restore')
      expect(restored.ok(), await restored.text()).toBe(true)

      // THEN: the post links all three tags again: the save kept the link it
      // could not show
      expect([...(await tagIdsOfPost(page))].sort()).toEqual(['1', '2', '3'])
    }
  )

  /**
   * Not implemented yet. The native post, the path of a reader without JavaScript only, does not
   * keep an untouched list: the page the server draws holds the tags as a text box filled with the
   * stored ids and no `_loaded:tags` beside it (only the island draws that mark), so the post
   * replaces the post's tags with the set the page was drawn with and takes off the link made
   * meanwhile.
   */
  test.fixme(
    'APP-PAGES-CRUD-130: without JavaScript, an edit form leaves a link list the editor did not touch as it is, so a link made meanwhile survives the save',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, browser, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the post tagged Engineering, Self-hosting and Databases, and the
      // editor on its edit form in a browser that runs no script
      await startServerWithSchema(inferredTagsDesk())
      await createAuthenticatedAdmin()
      await openTaggedDesk(page, executeQuery)
      const context = await browser.newContext({
        baseURL: new URL(page.url()).origin,
        javaScriptEnabled: false,
      })
      await context.addCookies(await page.context().cookies())
      try {
        const noScript = await context.newPage()
        await noScript.goto('/admin/posts/1/edit')
        await expect(noScript.getByLabel('Title')).toHaveValue('The first five minutes')

        // AND: while the form is open, the post is linked to Release notes elsewhere
        await linkReleaseNotesMeanwhile(page)

        // WHEN: the editor changes only the title and presses Save
        await noScript.getByLabel('Title').fill('The first five minutes, revised')
        await saveThePost(noScript)
      } finally {
        await context.close()
      }

      // THEN: the title is saved, and the post keeps every tag, Release notes included
      await expect
        .poll(async () => {
          const { rows } = await executeQuery('SELECT title FROM posts WHERE id = 1')
          return rows[0]?.title
        })
        .toBe('The first five minutes, revised')
      expect([...(await tagIdsOfPost(page))].sort()).toEqual(['1', '2', '3', '4'])
    }
  )

  test(
    'APP-PAGES-CRUD-M2M-LINKS-REGRESSION: an editor sees a post’s tags by name, removes one and adds another, and the post keeps exactly what the form shows',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      await startServerWithSchema(inferredTagsDesk())
      await createAuthenticatedAdmin()
      await openTaggedDesk(page, executeQuery)
      const form = page.locator('form')

      await test.step('APP-PAGES-CRUD-094: the tags read by name in the multi-value picker', async () => {
        await expect(form.getByText('3 of 5 linked')).toBeVisible()
        for (const name of ['Engineering', 'Self-hosting', 'Databases']) {
          await expect(form.getByRole('button', { name: `Remove ${name}` })).toBeVisible()
        }
        await expect(page.getByRole('combobox', { name: 'Tags' })).not.toHaveValue(/\[/)
        await expect(page.getByRole('combobox', { name: 'Author' })).toHaveValue(
          'Mireille Baptiste'
        )
      })

      await test.step('APP-PAGES-CRUD-095: removing a tag and saving keeps the others', async () => {
        await form.getByRole('button', { name: 'Remove Self-hosting' }).click()
        await page.getByRole('button', { name: 'Save' }).click()
        await expect.poll(async () => [...(await tagIdsOfPost(page))].sort()).toEqual(['1', '3'])
      })

      await test.step('APP-PAGES-CRUD-096: adding a tag and saving gains it', async () => {
        await page.goto('/admin/posts/1/edit')
        await waitForIslandReady(page)
        await expect(form.getByText('2 of 5 linked')).toBeVisible()
        await page.getByRole('combobox', { name: 'Tags' }).click()
        await page.getByRole('option', { name: 'Release notes' }).click()
        await page.getByRole('button', { name: 'Save' }).click()
        await expect
          .poll(async () => [...(await tagIdsOfPost(page))].sort())
          .toEqual(['1', '3', '4'])
      })

      await test.step('APP-PAGES-CRUD-101: the plain edit form leaves an untouched tag list as it is', async () => {
        await page.goto('/admin/posts/1/edit')
        await waitForIslandReady(page)
        await expect(form.getByText('3 of 5 linked')).toBeVisible()
        const linked = await page.request.patch('/api/tables/posts/records/1', {
          data: { fields: { tags: [2] } },
        })
        expect(linked.ok(), await linked.text()).toBe(true)
        await page.getByLabel('Title').fill('The first five minutes, revised')
        await saveThePost(page)
        await expect
          .poll(async () => {
            const { rows } = await executeQuery('SELECT title FROM posts WHERE id = 1')
            return rows[0]?.title
          })
          .toBe('The first five minutes, revised')
        expect([...(await tagIdsOfPost(page))].sort()).toEqual(['1', '2', '3', '4'])
        await page.goto('/admin/posts/1/edit')
        await waitForIslandReady(page)
        await form.getByRole('button', { name: 'Remove Self-hosting' }).click()
        await page.getByRole('button', { name: 'Save' }).click()
        await expect
          .poll(async () => [...(await tagIdsOfPost(page))].sort())
          .toEqual(['1', '3', '4'])
      })

      await test.step('APP-PAGES-CRUD-129: a link to a trashed tag is neither drawn nor counted, and an untouched save keeps it', async () => {
        const trashed = await page.request.delete('/api/tables/tags/records/3')
        expect(trashed.ok(), await trashed.text()).toBe(true)
        await page.goto('/admin/posts/1/edit')
        await waitForIslandReady(page)
        await expect(form.getByText('2 of 5 linked')).toBeVisible()
        await expect(form.getByRole('button', { name: 'Remove Databases' })).toHaveCount(0)
        await page.getByLabel('Title').fill('The first five minutes, second revision')
        await saveThePost(page)
        await expect
          .poll(async () => {
            const { rows } = await executeQuery('SELECT title FROM posts WHERE id = 1')
            return rows[0]?.title
          })
          .toBe('The first five minutes, second revision')
        const restored = await page.request.post('/api/tables/tags/records/3/restore')
        expect(restored.ok(), await restored.text()).toBe(true)
        expect([...(await tagIdsOfPost(page))].sort()).toEqual(['1', '3', '4'])
      })

      // A reboot: the audited desk stamps who changed a post, and lists the posts
      // with a quick-edit sheet; its unique titles let a save be refused.
      await test.step('APP-PAGES-CRUD-097: a link removed in the quick-edit sheet saves with no conflict', async () => {
        await startServerWithSchema(quickEditTagsDesk(), { freshDatabase: true })
        await createAuthenticatedAdmin()
        await openTaggedDesk(page, executeQuery)
        await page.goto('/admin/posts')
        const patches = watchPostPatches(page)
        await page.getByRole('row', { name: /The first five minutes/ }).click()
        const sheet = page.getByRole('dialog')
        await expect(sheet.getByLabel('Title')).toHaveValue('The first five minutes')
        await sheet.getByRole('button', { name: 'Remove Self-hosting' }).click()
        await sheet.getByRole('button', { name: 'Save' }).click()
        await expect.poll(async () => [...(await tagIdsOfPost(page))].sort()).toEqual(['1', '3'])
        expect(patches).not.toContain(409)
      })

      await test.step('APP-PAGES-CRUD-098: a refused save after a link was removed keeps every link', async () => {
        const retagged = await page.request.patch('/api/tables/posts/records/1', {
          data: { fields: { tags: [1, 2, 3] } },
        })
        expect(retagged.ok(), await retagged.text()).toBe(true)
        await executeQuery(
          "INSERT INTO posts (id, title, author) VALUES (2, 'Release checklist', 2)"
        )
        await page.goto('/admin/posts/1/edit')
        await waitForIslandReady(page)
        const patches = watchPostPatches(page)
        await form.getByRole('button', { name: 'Remove Self-hosting' }).click()
        await expect(form.getByText('2 of 5 linked')).toBeVisible()
        await page.getByLabel('Title').fill('Release checklist')
        await page.getByRole('button', { name: 'Save' }).click()
        await expect.poll(() => patches.some((status) => status >= 400)).toBe(true)
        const { rows } = await executeQuery('SELECT title FROM posts WHERE id = 1')
        expect(rows[0]?.title).toBe('The first five minutes')
        expect([...(await tagIdsOfPost(page))].sort()).toEqual(['1', '2', '3'])
        await page.getByLabel('Title').fill('The first five minutes, revised')
        await page.getByRole('button', { name: 'Save' }).click()
        await expect.poll(async () => [...(await tagIdsOfPost(page))].sort()).toEqual(['1', '3'])
      })

      // A reboot: the desk saves through the script, and its posts list their
      // co-authors too.
      await test.step('APP-PAGES-CRUD-099: a scripted save leaves untouched link lists out', async () => {
        await startServerWithSchema(scriptedTagsDesk(), { freshDatabase: true })
        await createAuthenticatedAdmin()
        await openScriptedDesk(page, executeQuery)
        await linkReleaseNotesMeanwhile(page)
        await page.getByLabel('Title').fill('The first five minutes, revised')
        const sent = nextPostPatch(page)
        await page.getByRole('button', { name: 'Save' }).click()
        const { fields } = await sent
        expect(fields['title']).toBe('The first five minutes, revised')
        expect(fields).not.toHaveProperty('tags')
        expect(fields).not.toHaveProperty('co_authors')
        await expect
          .poll(async () => {
            const { rows } = await executeQuery('SELECT title FROM posts WHERE id = 1')
            return rows[0]?.title
          })
          .toBe('The first five minutes, revised')
        expect(await linksOfPost(page)).toEqual({
          tags: ['1', '2', '3', '4'],
          coAuthors: ['2', '3'],
        })
      })

      await test.step('APP-PAGES-CRUD-100: a changed list is sent whole and replaces, an untouched one is left out', async () => {
        const retagged = await page.request.patch('/api/tables/posts/records/1', {
          data: { fields: { tags: [1, 2, 3] }, linkLists: 'replace' },
        })
        expect(retagged.ok(), await retagged.text()).toBe(true)
        await page.goto('/admin/posts/1/edit')
        await waitForIslandReady(page)
        await expect(form.getByRole('button', { name: /^Remove / })).toHaveCount(5)
        await linkReleaseNotesMeanwhile(page)
        await form.getByRole('button', { name: 'Remove Jonas Richter' }).click()
        await expect(form.getByRole('button', { name: 'Remove Jonas Richter' })).toHaveCount(0)
        const sent = nextPostPatch(page)
        await page.getByRole('button', { name: 'Save' }).click()
        const { fields, linkLists } = await sent
        expect(linkLists).toBe('replace')
        expect((fields['co_authors'] as readonly unknown[]).map(String)).toEqual(['3'])
        expect(fields).not.toHaveProperty('tags')
        await expect.poll(async () => (await linksOfPost(page)).coAuthors).toEqual(['3'])
        expect((await linksOfPost(page)).tags).toEqual(['1', '2', '3', '4'])
      })

      // Same boot: the desk's other form saves as it is edited.
      await test.step('APP-PAGES-CRUD-102: an auto-saved desk leaves untouched link lists out of each save', async () => {
        const relinked = await page.request.patch('/api/tables/posts/records/1', {
          data: { fields: { tags: [1, 2, 3], co_authors: [2, 3] }, linkLists: 'replace' },
        })
        expect(relinked.ok(), await relinked.text()).toBe(true)
        await page.goto('/admin/posts/1/desk')
        await waitForIslandReady(page)
        await expect(form.getByRole('button', { name: /^Remove / })).toHaveCount(5)
        await linkReleaseNotesMeanwhile(page)
        const titleSaved = nextPostPatch(page)
        await page.getByLabel('Title').fill('The first five minutes, auto-saved')
        const titleSave = await titleSaved
        expect(titleSave.fields['title']).toBe('The first five minutes, auto-saved')
        expect(titleSave.fields).not.toHaveProperty('tags')
        expect(titleSave.fields).not.toHaveProperty('co_authors')
        await expect
          .poll(async () => {
            const { rows } = await executeQuery('SELECT title FROM posts WHERE id = 1')
            return rows[0]?.title
          })
          .toBe('The first five minutes, auto-saved')
        expect(await linksOfPost(page)).toEqual({
          tags: ['1', '2', '3', '4'],
          coAuthors: ['2', '3'],
        })
        const coAuthorsSaved = nextPostPatch(page)
        await form.getByRole('button', { name: 'Remove Jonas Richter' }).click()
        const coAuthorsSave = await coAuthorsSaved
        expect(coAuthorsSave.linkLists).toBe('replace')
        expect((coAuthorsSave.fields['co_authors'] as readonly unknown[]).map(String)).toEqual([
          '3',
        ])
        expect(coAuthorsSave.fields).not.toHaveProperty('tags')
        await expect.poll(async () => (await linksOfPost(page)).coAuthors).toEqual(['3'])
        expect((await linksOfPost(page)).tags).toEqual(['1', '2', '3', '4'])
      })
    }
  )
})
