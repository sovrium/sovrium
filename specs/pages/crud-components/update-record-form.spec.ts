/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { waitForIslandReady } from '@/specs/fixtures/island'
import type { ExecuteQueryFn } from '@/specs/fixtures'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Update Record Form
 *
 * Source: docs/user-stories/as-developer/pages/crud-components.md
 * User Story: US-PAGES-CRUD-002
 */

/**
 * Bootstrapped operator for the permission specs that need a real `admin`
 * session (APP-PAGES-CRUD-035 and the matching regression step).
 */
const UPDATE_FORM_ADMIN = {
  email: 'admin@example.com',
  password: 'AdminPass123!',
  name: 'Update Form Admin',
}

/**
 * A blog editor's page, as the blog template declares it: the PAGE is bound to
 * one post by its `:id` route parameter, and each form nested inside the
 * layout containers names only its table. Two forms share the page so each
 * inheritance rule is read against the other:
 *
 * - `edit-post-form` — posts, no mode, crud `update`: inherits the post
 * - `author-profile-form` — authors, a different table that ALSO has a
 *   `slug` column, so a record leaking across tables would be visible
 *
 * Neither creates a record: adding one is a `forms[]` entry placed with `formRef`.
 */
const blogEditorSchema = {
  name: 'blog-editor',
  tables: [
    {
      name: 'posts',
      fields: [
        { name: 'title', type: 'single-line-text', required: true },
        { name: 'slug', type: 'single-line-text' },
        { name: 'excerpt', type: 'long-text' },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
    {
      name: 'authors',
      fields: [
        { name: 'name', type: 'single-line-text', required: true },
        { name: 'slug', type: 'single-line-text' },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [
    {
      name: 'admin-post-edit',
      path: '/admin/posts/:id/edit',
      meta: { lang: 'en-US', title: 'Edit post', description: 'Edit and publish a blog post' },
      dataSource: { table: 'posts', mode: 'single', param: 'id' },
      components: [
        {
          type: 'container',
          element: 'section',
          children: [
            { type: 'text', element: 'h1', content: 'Editing: $record.title' },
            {
              type: 'container',
              children: [
                {
                  type: 'form',
                  props: { id: 'edit-post-form' },
                  dataSource: { table: 'posts' },
                  fields: [
                    { field: 'title', label: 'Title' },
                    { field: 'slug', label: 'URL slug' },
                    { field: 'excerpt', label: 'Excerpt' },
                  ],
                  action: { type: 'crud', operation: 'update', table: 'posts' },
                },
              ],
            },
            {
              type: 'container',
              children: [
                {
                  type: 'form',
                  props: { id: 'author-profile-form' },
                  dataSource: { table: 'authors' },
                  fields: [
                    { field: 'name', label: 'Author name' },
                    { field: 'slug', label: 'Author slug' },
                  ],
                  action: { type: 'crud', operation: 'update', table: 'authors' },
                },
              ],
            },
          ],
        },
      ],
    },
  ],
} as const

/** One published post and one author, so the page resolves a real record. */
const seedBlogEditorRecords = async (
  executeQuery: (sql: string) => Promise<unknown>
): Promise<void> => {
  await executeQuery(
    "INSERT INTO posts (title, slug, excerpt) VALUES ('Why we self-host our analytics', 'why-we-self-host-our-analytics', 'Owning the numbers turned out to be cheaper than renting them.')"
  )
  await executeQuery("INSERT INTO authors (name, slug) VALUES ('Ada Lovelace', 'ada-lovelace')")
}

/**
 * An HR review page (APP-PAGES-CRUD-043..048). A member is a line manager:
 * the row-level rule shows them only their own reports, `salary` and
 * `performance_notes` are readable by admins alone, and `phone_extension` is
 * readable by everyone but not part of the form. The page holds ONE form,
 * bound to the record by its own `dataSource: { mode: single }` — the shape
 * the update-form story's configuration declares — and it lists four fields:
 * two the manager may read and the two they may not.
 */
const hrReviewSchema = {
  name: 'hr-reviews',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      name: 'employees',
      fields: [
        { name: 'name', type: 'single-line-text', required: true },
        { name: 'job_title', type: 'single-line-text' },
        { name: 'manager_id', type: 'single-line-text' },
        { name: 'phone_extension', type: 'single-line-text' },
        { name: 'salary', type: 'integer' },
        { name: 'performance_notes', type: 'long-text' },
      ],
      permissions: {
        read: ['admin', 'member'],
        update: ['admin', 'member'],
        fields: [
          { field: 'salary', read: ['admin'] },
          { field: 'performance_notes', read: ['admin'] },
        ],
      },
      rowLevelPermissions: {
        read: { when: { field: 'manager_id', operator: 'eq', value: '$currentUser.id' } },
      },
    },
  ],
  pages: [
    {
      name: 'employee-review',
      path: '/employees/:id/review',
      meta: { lang: 'en-US', title: 'Employee review', description: 'Review one employee' },
      components: [
        {
          type: 'form',
          props: { id: 'employee-review-form' },
          dataSource: { table: 'employees', mode: 'single', param: 'id' },
          fields: [
            { field: 'name', label: 'Name' },
            { field: 'job_title', label: 'Job title' },
            { field: 'salary', label: 'Salary' },
            { field: 'performance_notes', label: 'Performance notes' },
          ],
          action: { type: 'crud', operation: 'update', table: 'employees' },
        },
      ],
    },
  ],
} as const

/**
 * Jordan reports to the signed-in manager; Riley reports to someone else.
 * Every seeded value is distinctive, so finding one in the page's HTML means
 * the column itself reached it.
 */
const seedHrReviews = async (executeQuery: ExecuteQueryFn, managerId: string): Promise<void> => {
  await executeQuery([
    `INSERT INTO employees (name, job_title, manager_id, phone_extension, salary, performance_notes) VALUES ('Jordan Pike', 'Staff engineer', '${managerId}', 'ext. 4417', 187500, 'Flagged for a retention bonus in Q3')`,
    "INSERT INTO employees (name, job_title, manager_id, phone_extension, salary, performance_notes) VALUES ('Riley Chen', 'Product designer', 'another-manager', 'ext. 2290', 142000, 'Promotion case under review')",
  ])
}

const HR_MANAGER = {
  email: 'maya.okafor@example.com',
  password: 'ManagerPass123!',
  name: 'Maya Okafor',
}

const HR_ADMIN = { email: 'hr.admin@example.com', password: 'HrAdminPass123!', name: 'HR Admin' }

/**
 * APP-PAGES-CRUD-049 … -052 — the blog template's edit page, saved with its
 * button rather than field by field. What an editor leaves alone is left alone:
 *
 * - an empty `Publish at` is posted as `publish_at=`, which stores no date;
 * - an untouched cover is posted as `cover=`, which keeps the stored file;
 * - the author select posts the author's key, never the name it displays;
 * - an untouched tag list is posted as `tags=`, which keeps the stored links.
 */
const postDeskApp = (
  fields: readonly { readonly field: string; readonly label: string }[],
  options: {
    readonly autoSave?: { readonly saveMode: 'auto' }
  } = {}
) => ({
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
        { id: 5, name: 'cover', type: 'single-attachment' as const },
        { id: 7, name: 'publish_at', type: 'datetime' as const },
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
          allowMultiple: true,
          maxLinked: 5,
        },
        { id: 10, name: 'reading_minutes', type: 'integer' as const },
        {
          id: 11,
          name: 'section',
          type: 'single-select' as const,
          options: ['Essay', 'Field note', 'Release'],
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
          fields,
          ...(options.autoSave !== undefined && { autoSave: options.autoSave }),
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

const POST_DESK_ROWS = [
  "INSERT INTO authors (id, name) VALUES (1, 'Mireille Baptiste'), (2, 'Jonas Richter')",
  "INSERT INTO tags (id, name) VALUES (1, 'Engineering'), (2, 'Self-hosting')",
  "INSERT INTO posts (id, title, author, cover) VALUES (1, 'The first five minutes', 1, 'cover-first-five.png')",
]

/** Open the desk's edit page for the one post, as the editor. */
async function openPostDesk(page: Page, executeQuery: ExecuteQueryFn): Promise<void> {
  await executeQuery(POST_DESK_ROWS)
  await page.goto('/admin/posts/1/edit')
  await waitForIslandReady(page)
  await expect(page.getByLabel('Title')).toHaveValue('The first five minutes')
}

/** Tag the post Engineering through the records API, as the signed-in editor. */
async function tagPost(page: Page): Promise<void> {
  const tagged = await page.request.patch('/api/tables/posts/records/1', {
    data: { fields: { tags: [1] } },
  })
  expect(tagged.ok(), await tagged.text()).toBe(true)
}

/** The ids of the tags the post links to, as the records API reads them. */
async function tagIdsOfPost(page: Page): Promise<readonly string[]> {
  const response = await page.request.get('/api/tables/posts/records/1')
  const { fields } = (await response.json()) as { fields: { tags?: unknown } }
  const tags = Array.isArray(fields.tags) ? fields.tags : []
  return tags.map((tag: unknown) =>
    String(typeof tag === 'object' && tag !== null && 'id' in tag ? tag.id : tag)
  )
}

/** Pick an author in the form's record picker by the name it displays. */
async function chooseAuthor(page: Page, name: string): Promise<void> {
  const picker = page.getByRole('combobox', { name: 'Author' })
  await picker.click()
  await picker.fill(name.split(' ')[0] ?? name)
  await page.getByRole('option', { name }).click()
}

/**
 * APP-PAGES-CRUD-057 … -064 — clearing a value on purpose. An edit form
 * treats an EMPTY optional date, number, choice or link as untouched
 * (CRUD-049 … -052), so blanking one and pressing Save brings the old value
 * back. Clearing is an explicit gesture instead: a `Clear <label>` control,
 * offered on an optional field that holds a value, which the native save
 * posts as `_clear:<field>` (see `clear-marks-no-column-can-spell.spec.ts`) and the scripted save
 * sends as `null`. The records API honours both; an empty control without the marker keeps meaning
 * "untouched".
 */
const FILLED_POST = {
  publish_at: '2026-10-01T09:00:00.000Z',
  reading_minutes: 7,
  section: 'Essay',
  tags: [1, 2],
} as const

/** Give the post a publish date, a reading time, a section and two tags. */
async function fillPost(page: Page): Promise<void> {
  const filled = await page.request.patch('/api/tables/posts/records/1', {
    data: { fields: FILLED_POST },
  })
  expect(filled.ok(), await filled.text()).toBe(true)
}

/** The post's fields as the records API reads them. */
async function storedPost(page: Page): Promise<Record<string, unknown>> {
  const response = await page.request.get('/api/tables/posts/records/1')
  expect(response.ok(), await response.text()).toBe(true)
  return ((await response.json()) as { fields: Record<string, unknown> }).fields
}

/** A value the records API reads back as "nothing stored". */
const isCleared = (value: unknown): boolean =>
  value === null || value === undefined || (Array.isArray(value) && value.length === 0)

/**
 * The save sent `field` cleared: the form saves by script (DEC-1667), and its
 * JSON body stores a cleared field as `null` (a link list as no links).
 */
const expectClearMarkPosted = (body: string, field: string): void => {
  const { fields } = JSON.parse(body) as { readonly fields: Readonly<Record<string, unknown>> }
  expect(
    field in fields && isCleared(fields[field]),
    `the save marks ${field} cleared; it sent ${JSON.stringify(fields)}`
  ).toBe(true)
}

/**
 * Open the desk with Title and one clearable field, press that field's Clear
 * control, retitle the post and Save. Returns the body the save sent.
 */
async function clearOnDesk(
  page: Page,
  executeQuery: ExecuteQueryFn,
  label: string
): Promise<string> {
  await executeQuery(POST_DESK_ROWS)
  await fillPost(page)
  await page.goto('/admin/posts/1/edit')
  await waitForIslandReady(page)
  await expect(page.getByLabel('Title')).toHaveValue('The first five minutes')
  await page.getByRole('button', { name: `Clear ${label}` }).click()
  await page.getByLabel('Title').fill('The first five minutes are the whole product')
  const posted = page.waitForRequest(
    (r) => r.method() === 'PATCH' && r.url().endsWith('/api/tables/posts/records/1')
  )
  await page.getByRole('button', { name: 'Save' }).click()
  return (await posted).postData() ?? ''
}

/** The `[data-slot="field"]` box that holds the control named `name`. */
const fieldBox = (page: Page, name: string) =>
  page.locator('[data-slot="field"]', { has: page.locator(`[name="${name}"]`) })

test.describe('US-PAGES-CRUD-COMPONENTS-002: Update Record Form', () => {
  test(
    'APP-PAGES-CRUD-006: operation update renders form pre-filled with existing data',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: an edit page with a form bound to a single record via dataSource
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'posts',
            fields: [
              { name: 'title', type: 'single-line-text', required: true },
              { name: 'body', type: 'rich-text' },
              {
                name: 'status',
                type: 'single-select',
                options: ['draft', 'published', 'archived'],
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'edit-post',
            path: '/posts/:id/edit',
            meta: { lang: 'en-US', title: 'Edit Post', description: 'Edit an existing post' },
            components: [
              {
                type: 'form',
                props: { id: 'edit-post-form' },
                action: { type: 'crud', operation: 'update', table: 'posts' },
                dataSource: { table: 'posts', mode: 'single', param: 'id' },
              },
            ],
          },
        ],
      })

      // Insert an existing record to edit
      await executeQuery(
        "INSERT INTO posts (title, body, status) VALUES ('Existing Post', 'Post body content', 'draft')"
      )

      // WHEN: navigating to an edit page for an existing record
      await page.goto('/posts/1/edit')
      await waitForIslandReady(page)

      // THEN: the form should be pre-filled with existing record values
      await expect(page.locator('form#edit-post-form')).toBeVisible()
      await expect(page.locator('[name="title"]')).toHaveValue('Existing Post')
    }
  )

  test(
    'APP-PAGES-CRUD-007: form fields reflect current record values from data source',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: an edit form bound to an existing post record
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'posts',
            fields: [
              { name: 'title', type: 'single-line-text', required: true },
              { name: 'body', type: 'rich-text' },
              {
                name: 'status',
                type: 'single-select',
                options: ['draft', 'published', 'archived'],
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'edit-post',
            path: '/posts/:id/edit',
            meta: { lang: 'en-US', title: 'Edit Post', description: 'Edit an existing post' },
            components: [
              {
                type: 'form',
                props: { id: 'edit-post-form' },
                action: { type: 'crud', operation: 'update', table: 'posts' },
                dataSource: { table: 'posts', mode: 'single', param: 'id' },
              },
            ],
          },
        ],
      })

      // Insert an existing record to edit
      await executeQuery(
        "INSERT INTO posts (title, body, status) VALUES ('My Blog Post', 'Some rich text content', 'published')"
      )

      // WHEN: navigating to the edit page
      await page.goto('/posts/1/edit')
      await waitForIslandReady(page)

      // THEN: form fields should reflect current record values
      await expect(page.locator('[name="title"]')).toBeVisible()
      await expect(page.locator('[name="title"]')).toHaveValue('My Blog Post')
      // rich-text uses a hidden input for form submission (Tiptap contenteditable div is the visible editor)
      await expect(page.locator('[name="body"]')).toBeAttached()
      await expect(page.locator('[name="status"]')).toBeVisible()
      // Select field should have the record's status value
      await expect(page.locator('[name="status"]')).toHaveValue('published')
    }
  )

  test(
    'APP-PAGES-CRUD-008: modified fields validated before submission',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: an edit form with a required title field
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'posts',
            fields: [
              { name: 'title', type: 'single-line-text', required: true },
              { name: 'body', type: 'rich-text' },
              {
                name: 'status',
                type: 'single-select',
                options: ['draft', 'published', 'archived'],
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'edit-post',
            path: '/posts/:id/edit',
            meta: { lang: 'en-US', title: 'Edit Post', description: 'Edit an existing post' },
            components: [
              {
                type: 'form',
                props: { id: 'edit-post-form' },
                action: { type: 'crud', operation: 'update', table: 'posts' },
                dataSource: { table: 'posts', mode: 'single', param: 'id' },
              },
            ],
          },
        ],
      })

      // Insert an existing record to edit
      await executeQuery(
        "INSERT INTO posts (title, body, status) VALUES ('Existing Post', 'Content here', 'draft')"
      )

      // WHEN: clearing the required field and submitting
      await page.goto('/posts/1/edit')
      await waitForIslandReady(page)
      await expect(page.locator('[name="title"]')).toHaveValue('Existing Post')
      await page.locator('[name="title"]').clear()
      await page.locator('#edit-post-form button[type="submit"]').click()

      // THEN: validation error should appear for the cleared required field
      await expect(page.locator('#edit-post-form [data-error="title"]')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-CRUD-009: update operation requires update permission',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: an edit form on a table with update permission restricted to admin/editor
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
          roles: [{ name: 'editor' }],
        },
        tables: [
          {
            name: 'posts',
            fields: [
              { name: 'title', type: 'single-line-text', required: true },
              { name: 'body', type: 'rich-text' },
              {
                name: 'status',
                type: 'single-select',
                options: ['draft', 'published', 'archived'],
              },
            ],
            permissions: { update: ['admin', 'editor'] },
          },
        ],
        pages: [
          {
            name: 'edit-post',
            path: '/posts/:id/edit',
            meta: { lang: 'en-US', title: 'Edit Post', description: 'Edit an existing post' },
            components: [
              {
                type: 'form',
                props: { id: 'edit-post-form' },
                action: { type: 'crud', operation: 'update', table: 'posts' },
                dataSource: { table: 'posts', mode: 'single', param: 'id' },
              },
            ],
          },
        ],
      })

      // Insert a record so the page has something to render
      await executeQuery(
        "INSERT INTO posts (title, body, status) VALUES ('Protected Post', 'Content', 'draft')"
      )

      // WHEN: an unauthenticated user navigates to the edit page
      await page.goto('/posts/1/edit')

      // THEN: the edit form should not be rendered (permission denied)
      await expect(page.locator('form#edit-post-form')).toBeHidden()
    }
  )

  test(
    "APP-PAGES-CRUD-035: update permission 'authenticated' renders the form for every signed-in role",
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      signUp,
      signIn,
      signOut,
      adminSetRole,
    }) => {
      // GIVEN: an edit form on a table whose update permission is the STRING
      // literal `'authenticated'` — the middle rung of the three-format
      // permission ladder (`PermissionValueSchema`), meaning "any signed-in
      // caller, whatever their role". It is a rung, NOT a role name, so the
      // render gate must never compare a role against its characters.
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
            roles: [{ name: 'editor', level: 30 }],
          },
          tables: [
            {
              name: 'posts',
              fields: [
                { name: 'title', type: 'single-line-text', required: true },
                { name: 'body', type: 'rich-text' },
              ],
              permissions: { read: 'all', update: 'authenticated' },
            },
          ],
          pages: [
            {
              name: 'edit-post',
              path: '/posts/:id/edit',
              meta: { lang: 'en-US', title: 'Edit Post', description: 'Edit an existing post' },
              components: [
                {
                  type: 'form',
                  props: { id: 'edit-post-form' },
                  action: { type: 'crud', operation: 'update', table: 'posts' },
                  dataSource: { table: 'posts', mode: 'single', param: 'id' },
                },
              ],
            },
          ],
        },
        { adminBootstrap: UPDATE_FORM_ADMIN }
      )

      // Insert a record so the page has something to render
      await executeQuery("INSERT INTO posts (title, body) VALUES ('Editable Post', 'Content')")

      // WHEN: an anonymous visitor opens the edit page
      await signOut()
      await page.goto('/posts/1/edit')

      // THEN: the form is hidden. This is the CONTROL: `'authenticated'`
      // requires a session, so the open verdicts below cannot be explained by
      // the gate having simply stopped gating.
      await expect(page.locator('form#edit-post-form')).toBeHidden()

      // WHEN: an ordinary signed-in `member` — a role sharing no substring with
      // the literal — opens the same page
      const memberAuth = await signUp({
        email: 'member@example.com',
        password: 'MemberPass123!',
        name: 'Any Signed In Member',
      })
      await page.goto('/posts/1/edit')

      // THEN: the form renders. Every signed-in caller satisfies the rung.
      await expect(page.locator('form#edit-post-form')).toBeVisible()

      // WHEN: a user holding the custom `editor` role opens the page. Promotion
      // goes through the admin API, which revokes the target's sessions, so the
      // editor signs back in afterwards.
      await signIn({ email: UPDATE_FORM_ADMIN.email, password: UPDATE_FORM_ADMIN.password })
      await adminSetRole(memberAuth.user.id, 'editor')
      await signIn({ email: 'member@example.com', password: 'MemberPass123!' })
      await page.goto('/posts/1/edit')

      // THEN: the form renders for that role too — the verdict is driven by the
      // presence of a session, never by which characters the role name happens
      // to share with the word "authenticated".
      await expect(page.locator('form#edit-post-form')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-CRUD-018: successful update persists changes to database',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: an edit form bound to an existing post record
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'posts',
            fields: [
              { name: 'title', type: 'single-line-text', required: true },
              { name: 'body', type: 'rich-text' },
              {
                name: 'status',
                type: 'single-select',
                options: ['draft', 'published', 'archived'],
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'edit-post',
            path: '/posts/:id/edit',
            meta: { lang: 'en-US', title: 'Edit Post', description: 'Edit an existing post' },
            components: [
              {
                type: 'form',
                props: { id: 'edit-post-form' },
                action: { type: 'crud', operation: 'update', table: 'posts' },
                dataSource: { table: 'posts', mode: 'single', param: 'id' },
              },
            ],
          },
        ],
      })

      // Insert an existing record to edit
      await executeQuery(
        "INSERT INTO posts (title, body, status) VALUES ('Original Title', 'Original body', 'draft')"
      )

      // WHEN: modifying the title and submitting
      await page.goto('/posts/1/edit')
      await waitForIslandReady(page)
      await expect(page.locator('[name="title"]')).toHaveValue('Original Title')
      await page.locator('[name="title"]').clear()
      await page.locator('[name="title"]').fill('Updated Title')
      await page.locator('#edit-post-form button[type="submit"]').click()

      // THEN: the updated value should be persisted in the database (the save
      // goes by script, the page staying where it is)
      await expect
        .poll(async () => (await executeQuery('SELECT title FROM posts WHERE id = 1')).rows)
        .toEqual([{ title: 'Updated Title' }])
    }
  )

  test(
    'APP-PAGES-CRUD-019: successful update triggers onSuccess redirect',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: an edit form with onSuccess redirect to /posts
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'posts',
            fields: [
              { name: 'title', type: 'single-line-text', required: true },
              { name: 'body', type: 'rich-text' },
              {
                name: 'status',
                type: 'single-select',
                options: ['draft', 'published', 'archived'],
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'edit-post',
            path: '/posts/:id/edit',
            meta: { lang: 'en-US', title: 'Edit Post', description: 'Edit an existing post' },
            components: [
              {
                type: 'form',
                props: { id: 'edit-post-form' },
                action: {
                  type: 'crud',
                  operation: 'update',
                  table: 'posts',
                  onSuccess: { navigate: '/posts' },
                },
                dataSource: { table: 'posts', mode: 'single', param: 'id' },
              },
            ],
          },
          {
            name: 'posts-list',
            path: '/posts',
            meta: { lang: 'en-US', title: 'Posts', description: 'All posts' },
            components: [
              { type: 'text', element: 'h2', props: { id: 'posts-heading' }, content: 'All Posts' },
            ],
          },
        ],
      })

      // Insert an existing record to edit
      await executeQuery(
        "INSERT INTO posts (title, body, status) VALUES ('Post to Update', 'Content', 'draft')"
      )

      // WHEN: modifying the title and submitting
      await page.goto('/posts/1/edit')
      await waitForIslandReady(page)
      await page.locator('[name="title"]').clear()
      await page.locator('[name="title"]').fill('Updated Post')
      await page.locator('#edit-post-form button[type="submit"]').click()

      // THEN: the browser should redirect to the posts list
      await expect(page).toHaveURL('/posts')
    }
  )

  // A `json` field holds an object and edits in a text control. The SSR
  // skeleton coerces it with `String()`, so the control ships "[object Object]"
  // — and because the island captures the skeleton's values as its initial
  // values, the hydrated form keeps showing it, even though the island's own
  // record-based initial value JSON-encodes.
  test(
    'APP-PAGES-CRUD-038: an update form shows an object-valued json field as JSON text, in the server-rendered form and after hydration, never as [object Object]',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: an edit page for posts, whose json `metadata` holds an object
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'posts',
            fields: [
              { name: 'title', type: 'single-line-text', required: true },
              { name: 'metadata', type: 'json' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'edit-post',
            path: '/posts/:id/edit',
            meta: { lang: 'en-US', title: 'Edit Post', description: 'Edit an existing post' },
            components: [
              {
                type: 'form',
                props: { id: 'edit-post-form' },
                action: { type: 'crud', operation: 'update', table: 'posts' },
                dataSource: { table: 'posts', mode: 'single', param: 'id' },
              },
            ],
          },
        ],
      })
      await executeQuery(
        `INSERT INTO posts (title, metadata) VALUES ('Launch notes', '{"source":"newsletter","tags":["launch","q3"]}')`
      )

      // WHEN: the edit page is served
      const html = await (await page.request.get('/posts/1/edit')).text()

      // THEN: the server-rendered form never carries "[object Object]"
      expect(html).toContain('Launch notes')
      expect(html).not.toContain('[object Object]')

      // WHEN: the form hydrates in the browser
      await page.goto('/posts/1/edit')
      await waitForIslandReady(page)

      // THEN: the metadata control holds the stored object as JSON text
      const metadata = page.locator('#edit-post-form [name="metadata"]')
      await expect(metadata).not.toHaveValue('[object Object]')
      await expect
        .poll(async () => JSON.parse(await metadata.inputValue()) as unknown)
        .toEqual({ source: 'newsletter', tags: ['launch', 'q3'] })
    }
  )

  // ============================================================================
  // A form nested on a page bound to one record inherits that record
  // (US-PAGES-CRUD-COMPONENTS-002, APP-PAGES-CRUD-039..042)
  //
  // The page owns the record: `dataSource: { table: posts, mode: single,
  // param: id }` at PAGE level, as the blog template's edit page declares it.
  // The forms sit inside layout containers and name only their table. The
  // editor's page carries two of them so each rule is read against the
  // other: the post's own edit form, and an author form bound to a
  // DIFFERENT table that shares a `slug` column with posts.
  // ============================================================================

  test(
    'APP-PAGES-CRUD-039: a form nested on a single-record page, bound to the page table with no mode of its own, opens with that record values',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: an editor page bound to one post, whose edit form names only its table
      await startServerWithSchema(blogEditorSchema)
      await seedBlogEditorRecords(executeQuery)

      // WHEN: the editor opens the post
      await page.goto('/admin/posts/1/edit')
      await waitForIslandReady(page)

      // THEN: the page resolved the post — its heading carries the title...
      await expect(page.locator('h1')).toHaveText('Editing: Why we self-host our analytics')

      // ...AND the edit form opens with that post's values, not empty inputs
      const editForm = page.locator('#edit-post-form')
      await expect(editForm.locator('[name="title"]')).toHaveValue('Why we self-host our analytics')
      await expect(editForm.locator('[name="slug"]')).toHaveValue('why-we-self-host-our-analytics')
      await expect(editForm.locator('[name="excerpt"]')).toHaveValue(
        'Owning the numbers turned out to be cheaper than renting them.'
      )
    }
  )

  test(
    'APP-PAGES-CRUD-040: submitting that inherited form updates the page record instead of creating a new one',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the editor page for one post. Whether the form opened prefilled
      // is APP-PAGES-CRUD-039's question; this one asks only where the save goes.
      await startServerWithSchema(blogEditorSchema)
      await seedBlogEditorRecords(executeQuery)
      await page.goto('/admin/posts/1/edit')
      await waitForIslandReady(page)
      const editForm = page.locator('#edit-post-form')
      await expect(editForm.locator('[name="title"]')).toBeVisible()

      // WHEN: the editor retitles the post and saves
      await editForm.locator('[name="title"]').fill('Why we moved our analytics in-house')
      await editForm.locator('button[type="submit"]').click()

      // THEN: the records API still holds exactly one post — nothing was created...
      await expect
        .poll(
          async () => {
            const res = await page.request.get('/api/tables/posts/records')
            if (!res.ok()) return []
            const body = (await res.json()) as {
              records?: ReadonlyArray<{ fields?: { title?: string } }>
            }
            return (body.records ?? []).map((record) => record.fields?.title)
          },
          { timeout: 10_000, message: 'the save never reached the post it was editing' }
        )
        // ...AND that post now carries the new title
        .toEqual(['Why we moved our analytics in-house'])
    }
  )

  test(
    'APP-PAGES-CRUD-041: a form on the same page bound to a different table does not inherit the page record',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the editor page for one post, which also carries an author form
      // bound to `authors` — a table that shares the `slug` column with posts
      await startServerWithSchema(blogEditorSchema)
      await seedBlogEditorRecords(executeQuery)

      // WHEN: the editor opens the post
      await page.goto('/admin/posts/1/edit')
      await waitForIslandReady(page)

      // THEN: the page resolved the post (positive control)...
      await expect(page.locator('h1')).toHaveText('Editing: Why we self-host our analytics')

      // ...AND the author form stays empty: the post's slug never lands in it
      const authorForm = page.locator('#author-profile-form')
      await expect(authorForm.locator('[name="slug"]')).toBeVisible()
      await expect(authorForm.locator('[name="slug"]')).toHaveValue('')
      await expect(authorForm.locator('[name="name"]')).toHaveValue('')
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ONE OPTIMIZED test verifying components work together efficiently
  // Covers: pre-fill, field values, validation, permission, persistence, redirect, json display
  // ============================================================================

  // ============================================================================
  // A single-record form prints only what the visitor may read
  // (US-PAGES-CRUD-COMPONENTS-002, APP-PAGES-CRUD-043..048)
  //
  // A form bound by its own `dataSource: { mode: single }` serialises the
  // record it resolved into its island props, so every column that reaches the
  // record reaches the page HTML — whether or not the visitor may read it, and
  // whether or not the form shows it. The record the form receives follows the
  // records API: the table's read permission, the row-level rule, and each
  // field's read audience, narrowed further to the fields the form lists.
  // Assertions read the raw HTML the server sends and the island's props.
  // ============================================================================

  test(
    'APP-PAGES-CRUD-043: a single-record form never puts a field the visitor may not read in the page, and prefills the readable ones',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: a manager signed in, and one of their reports
      await startServerWithSchema(hrReviewSchema)
      const { user: manager } = await createAuthenticatedMember(HR_MANAGER)
      await seedHrReviews(executeQuery, manager.id)

      // WHEN: the manager opens the review page for that report
      const html = await (await page.request.get('/employees/1/review')).text()
      await page.goto('/employees/1/review')
      await waitForIslandReady(page)
      const islandProps =
        (await page.locator('[data-island="crud-form"]').getAttribute('data-island-props')) ?? ''

      // THEN: the admin-only values are neither in the HTML nor in the island props...
      expect(html).not.toContain('187500')
      expect(html).not.toContain('Flagged for a retention bonus in Q3')
      expect(islandProps).not.toContain('187500')
      expect(islandProps).not.toContain('Flagged for a retention bonus in Q3')
      // ...while the fields the manager may read open with their values
      const form = page.locator('#employee-review-form')
      await expect(form.locator('[name="name"]')).toHaveValue('Jordan Pike')
      await expect(form.locator('[name="job_title"]')).toHaveValue('Staff engineer')
    }
  )

  test(
    'APP-PAGES-CRUD-044: the same single-record form opens with the restricted fields filled in for an admin',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
    }) => {
      // GIVEN: Jordan's record, and an admin — who may read every column — signed in
      await startServerWithSchema(hrReviewSchema)
      const { user: manager } = await createAuthenticatedMember(HR_MANAGER)
      await seedHrReviews(executeQuery, manager.id)
      await createAuthenticatedAdmin(HR_ADMIN)

      // WHEN: the admin opens the review page
      await page.goto('/employees/1/review')
      await waitForIslandReady(page)

      // THEN: every listed field opens with its value, the restricted ones included.
      // A control: pruning must not take it away from the admin.
      const form = page.locator('#employee-review-form')
      await expect(form.locator('[name="name"]')).toHaveValue('Jordan Pike')
      await expect(form.locator('[name="salary"]')).toHaveValue('187500')
      await expect(form.locator('[name="performance_notes"]')).toHaveValue(
        'Flagged for a retention bonus in Q3'
      )
    }
  )

  test(
    'APP-PAGES-CRUD-045: a visitor the table read permission refuses gets the page without the record',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedViewer,
    }) => {
      // GIVEN: Jordan's record, and a viewer — a role the table's read
      // permission does not name — signed in
      await startServerWithSchema(hrReviewSchema)
      const { user: manager } = await createAuthenticatedMember(HR_MANAGER)
      await seedHrReviews(executeQuery, manager.id)
      await createAuthenticatedViewer({
        email: 'sam.intern@example.com',
        password: 'ViewerPass123!',
        name: 'Sam Intern',
      })

      // WHEN: the viewer opens the review page
      const response = await page.request.get('/employees/1/review')
      const html = await response.text()

      // A control: the table-read gate empties this form, and the record projection must keep it
      // empty.
      // THEN: the page still answers, the way a grid the visitor may not read
      // renders empty rather than failing the page...
      expect(response.status()).toBe(200)
      // ...and no value of the record is anywhere in it
      expect(html).not.toContain('Jordan Pike')
      expect(html).not.toContain('Staff engineer')
      expect(html).not.toContain('187500')
      expect(html).not.toContain('ext. 4417')
    }
  )

  test(
    'APP-PAGES-CRUD-046: a single-record form does not put a column it does not list in the page',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: a manager signed in, and a report whose phone extension the
      // manager may read but the review form does not list
      await startServerWithSchema(hrReviewSchema)
      const { user: manager } = await createAuthenticatedMember(HR_MANAGER)
      await seedHrReviews(executeQuery, manager.id)

      // WHEN: the manager opens the review page
      const html = await (await page.request.get('/employees/1/review')).text()

      // THEN: the form carries the fields it lists and nothing more — the
      // unlisted column is readable, and still has no business in this page
      expect(html).toContain('Jordan Pike')
      expect(html).not.toContain('ext. 4417')
    }
  )

  test(
    'APP-PAGES-CRUD-047: saving a single-record form leaves the fields the visitor may not read unchanged',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
    }) => {
      // GIVEN: a manager signed in on a report's review page. The manager may
      // update the table, and no field-level write rule protects the two
      // columns they may not read — the records API accepts a write to them.
      await startServerWithSchema(hrReviewSchema)
      const { user: manager } = await createAuthenticatedMember(HR_MANAGER)
      await seedHrReviews(executeQuery, manager.id)
      await page.goto('/employees/1/review')
      await waitForIslandReady(page)
      const form = page.locator('#employee-review-form')
      await expect(form.locator('[name="job_title"]')).toHaveValue('Staff engineer')

      // WHEN: the manager retitles the report and saves
      await form.locator('[name="job_title"]').fill('Principal engineer')
      await form.locator('button[type="submit"]').click()

      // A guard: the form is not prefilled with the columns the manager
      // may not read, and renders no input for them — so the save must send
      // nothing for them, rather than an empty value over the stored one.
      // THEN: as the admin reads it through the records API, the new title
      // landed and neither restricted column was overwritten by the save
      await createAuthenticatedAdmin(HR_ADMIN)
      await expect
        .poll(
          async () => {
            const res = await page.request.get('/api/tables/employees/records/1')
            if (!res.ok()) return undefined
            const body = (await res.json()) as {
              fields?: { job_title?: string; salary?: number; performance_notes?: string }
            }
            return body.fields
          },
          { timeout: 10_000, message: 'the save never reached the record it was editing' }
        )
        .toMatchObject({
          job_title: 'Principal engineer',
          salary: 187_500,
          performance_notes: 'Flagged for a retention bonus in Q3',
        })
    }
  )

  test(
    'APP-PAGES-CRUD-048: a single-record form bound to a record the row-level rule hides puts none of it in the page',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: a manager signed in, and Riley, who reports to another manager
      await startServerWithSchema(hrReviewSchema)
      const { user: manager } = await createAuthenticatedMember(HR_MANAGER)
      await seedHrReviews(executeQuery, manager.id)

      // WHEN: the manager opens the review page for Riley's record
      const html = await (await page.request.get('/employees/2/review')).text()

      // THEN: no value of the hidden record is in the page, readable columns included
      expect(html).not.toContain('Riley Chen')
      expect(html).not.toContain('Product designer')
      expect(html).not.toContain('142000')
    }
  )

  test(
    'APP-PAGES-CRUD-UPDATE-REGRESSION: user can complete full update record workflow',
    { tag: ['@regression', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      signOut,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      createAuthenticatedViewer,
      request,
    }) => {
      // Group 1: Update form with standard config (specs 006-008)
      await test.step('Setup: Start server with edit form', async () => {
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              name: 'posts',
              fields: [
                { name: 'title', type: 'single-line-text', required: true },
                { name: 'body', type: 'rich-text' },
                {
                  name: 'status',
                  type: 'single-select',
                  options: ['draft', 'published', 'archived'],
                },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
          pages: [
            {
              name: 'edit-post',
              path: '/posts/:id/edit',
              meta: {
                lang: 'en-US',
                title: 'Edit Post',
                description: 'Edit an existing post',
              },
              components: [
                {
                  type: 'form',
                  props: { id: 'edit-post-form' },
                  action: { type: 'crud', operation: 'update', table: 'posts' },
                  dataSource: { table: 'posts', mode: 'single', param: 'id' },
                },
              ],
            },
          ],
        })

        // Insert an existing record to edit
        await executeQuery(
          "INSERT INTO posts (title, body, status) VALUES ('Regression Post', 'Rich text body', 'published')"
        )
      })

      await test.step('APP-PAGES-CRUD-006: Render form pre-filled with existing data', async () => {
        await page.goto('/posts/1/edit')
        await waitForIslandReady(page)
        await expect(page.locator('form#edit-post-form')).toBeVisible()
        await expect(page.locator('[name="title"]')).toHaveValue('Regression Post')
      })

      await test.step('APP-PAGES-CRUD-007: Fields reflect current record values', async () => {
        await page.goto('/posts/1/edit')
        await waitForIslandReady(page)
        await expect(page.locator('[name="title"]')).toBeVisible()
        await expect(page.locator('[name="title"]')).toHaveValue('Regression Post')
        // rich-text uses a hidden input for form submission (Tiptap contenteditable div is the visible editor)
        await expect(page.locator('[name="body"]')).toBeAttached()
        await expect(page.locator('[name="status"]')).toBeVisible()
        await expect(page.locator('[name="status"]')).toHaveValue('published')
      })

      await test.step('APP-PAGES-CRUD-008: Validate modified fields before submission', async () => {
        await page.goto('/posts/1/edit')
        await waitForIslandReady(page)
        await expect(page.locator('[name="title"]')).toHaveValue('Regression Post')
        await page.locator('[name="title"]').clear()
        await page.locator('#edit-post-form button[type="submit"]').click()
        await expect(page.locator('#edit-post-form [data-error="title"]')).toBeVisible()
      })

      await test.step('APP-PAGES-CRUD-018: Verify update persists changes to database', async () => {
        await page.goto('/posts/1/edit')
        await waitForIslandReady(page)
        await expect(page.locator('[name="title"]')).toHaveValue('Regression Post')
        await page.locator('[name="title"]').clear()
        await page.locator('[name="title"]').fill('Regression Updated')

        // Submit form — the save goes by script, the page staying where it is
        await page.locator('#edit-post-form button[type="submit"]').click()

        // Verify the change was persisted in the database
        await expect
          .poll(async () => (await executeQuery('SELECT title FROM posts WHERE id = 1')).rows)
          .toEqual([{ title: 'Regression Updated' }])
      })

      // Group 2: Update with onSuccess redirect (spec 019)
      await test.step('APP-PAGES-CRUD-019: Successful update triggers onSuccess redirect', async () => {
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              name: 'posts',
              fields: [
                { name: 'title', type: 'single-line-text', required: true },
                { name: 'body', type: 'rich-text' },
                {
                  name: 'status',
                  type: 'single-select',
                  options: ['draft', 'published', 'archived'],
                },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
          pages: [
            {
              name: 'edit-post',
              path: '/posts/:id/edit',
              meta: {
                lang: 'en-US',
                title: 'Edit Post',
                description: 'Edit an existing post',
              },
              components: [
                {
                  type: 'form',
                  props: { id: 'edit-post-form' },
                  action: {
                    type: 'crud',
                    operation: 'update',
                    table: 'posts',
                    onSuccess: { navigate: '/posts' },
                  },
                  dataSource: { table: 'posts', mode: 'single', param: 'id' },
                },
              ],
            },
            {
              name: 'posts-list',
              path: '/posts',
              meta: { lang: 'en-US', title: 'Posts', description: 'All posts' },
              components: [
                {
                  type: 'text',
                  element: 'h2',
                  props: { id: 'posts-heading' },
                  content: 'All Posts',
                },
              ],
            },
          ],
        })

        await executeQuery(
          "INSERT INTO posts (title, body, status) VALUES ('Post to Update', 'Content', 'draft')"
        )

        await page.goto('/posts/1/edit')
        await waitForIslandReady(page)
        await page.locator('[name="title"]').clear()
        await page.locator('[name="title"]').fill('Updated Post')
        await page.locator('#edit-post-form button[type="submit"]').click()
        await expect(page).toHaveURL('/posts')
      })

      // Group 3: Update with permission restriction (spec 009)
      await test.step('APP-PAGES-CRUD-009: Hide form when update permission denied', async () => {
        await startServerWithSchema({
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
            roles: [{ name: 'editor' }],
          },
          tables: [
            {
              name: 'posts',
              fields: [
                { name: 'title', type: 'single-line-text', required: true },
                { name: 'body', type: 'rich-text' },
                {
                  name: 'status',
                  type: 'single-select',
                  options: ['draft', 'published', 'archived'],
                },
              ],
              permissions: { update: ['admin', 'editor'] },
            },
          ],
          pages: [
            {
              name: 'edit-post',
              path: '/posts/:id/edit',
              meta: {
                lang: 'en-US',
                title: 'Edit Post',
                description: 'Edit an existing post',
              },
              components: [
                {
                  type: 'form',
                  props: { id: 'edit-post-form' },
                  action: { type: 'crud', operation: 'update', table: 'posts' },
                  dataSource: { table: 'posts', mode: 'single', param: 'id' },
                },
              ],
            },
          ],
        })

        // Insert a record so the page has something to render
        await executeQuery(
          "INSERT INTO posts (title, body, status) VALUES ('Protected Post', 'Content', 'draft')"
        )

        await page.goto('/posts/1/edit')
        await expect(page.locator('form#edit-post-form')).toBeHidden()
      })

      // Group 4: the render gate honours the `'authenticated'` rung (spec 035)
      await test.step("APP-PAGES-CRUD-035: 'authenticated' hides from anonymous, renders for a signed-in member", async () => {
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          // `posts` MUST keep the field set every earlier step in this
          // regression declared. The fixture reboots onto the SAME database, so
          // dropping `status` here is a destructive schema change and the
          // server refuses to start (SchemaInitializationError) — failing this
          // step for a reason unrelated to permissions.
          tables: [
            {
              name: 'posts',
              fields: [
                { name: 'title', type: 'single-line-text', required: true },
                { name: 'body', type: 'rich-text' },
                {
                  name: 'status',
                  type: 'single-select',
                  options: ['draft', 'published', 'archived'],
                },
              ],
              permissions: { read: 'all', update: 'authenticated' },
            },
          ],
          pages: [
            {
              name: 'edit-post',
              path: '/posts/:id/edit',
              meta: {
                lang: 'en-US',
                title: 'Edit Post',
                description: 'Edit an existing post',
              },
              components: [
                {
                  type: 'form',
                  props: { id: 'edit-post-form' },
                  action: { type: 'crud', operation: 'update', table: 'posts' },
                  dataSource: { table: 'posts', mode: 'single', param: 'id' },
                },
              ],
            },
          ],
        })

        await executeQuery("INSERT INTO posts (title, body) VALUES ('Editable Post', 'Content')")

        // Anonymous is refused (control) ...
        await signOut()
        await page.goto('/posts/1/edit')
        await expect(page.locator('form#edit-post-form')).toBeHidden()

        // ... and any signed-in role is admitted.
        await createAuthenticatedMember({
          email: 'member@example.com',
          password: 'MemberPass123!',
          name: 'Any Signed In Member',
        })
        await page.goto('/posts/1/edit')
        await expect(page.locator('form#edit-post-form')).toBeVisible()
      })

      // Group 5: an object-valued json field in the update form (spec 038)
      await test.step('APP-PAGES-CRUD-038: an object-valued json field shows as JSON text, never [object Object]', async () => {
        // The reboot keeps the database, so `posts` keeps every field the
        // earlier steps declared and only ADDS `metadata` (additive, not
        // destructive).
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              name: 'posts',
              fields: [
                { name: 'title', type: 'single-line-text', required: true },
                { name: 'body', type: 'rich-text' },
                {
                  name: 'status',
                  type: 'single-select',
                  options: ['draft', 'published', 'archived'],
                },
                { name: 'metadata', type: 'json' },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
          pages: [
            {
              name: 'edit-post',
              path: '/posts/:id/edit',
              meta: {
                lang: 'en-US',
                title: 'Edit Post',
                description: 'Edit an existing post',
              },
              components: [
                {
                  type: 'form',
                  props: { id: 'edit-post-form' },
                  action: { type: 'crud', operation: 'update', table: 'posts' },
                  dataSource: { table: 'posts', mode: 'single', param: 'id' },
                },
              ],
            },
          ],
        })
        const {
          rows: [launch],
        } = await executeQuery(
          `INSERT INTO posts (title, metadata) VALUES ('Launch notes', '{"source":"newsletter","tags":["launch","q3"]}') RETURNING id`
        )
        const editPath = `/posts/${String(launch.id)}/edit`

        const html = await (await page.request.get(editPath)).text()
        expect(html).toContain('Launch notes')
        expect(html).not.toContain('[object Object]')

        await page.goto(editPath)
        await waitForIslandReady(page)
        const metadata = page.locator('#edit-post-form [name="metadata"]')
        await expect(metadata).not.toHaveValue('[object Object]')
        await expect
          .poll(async () => JSON.parse(await metadata.inputValue()) as unknown)
          .toEqual({ source: 'newsletter', tags: ['launch', 'q3'] })
      })

      {
        await test.step('APP-PAGES-CRUD-PREFILL-REGRESSION: an editor edits a post from a page bound to it, and only the matching form inherits the record — Setup: start the editor page bound to one post', async () => {
          await startServerWithSchema(blogEditorSchema, { freshDatabase: true })
          await seedBlogEditorRecords(executeQuery)
          await page.goto('/admin/posts/1/edit')
          await waitForIslandReady(page)
          await expect(page.locator('h1')).toHaveText('Editing: Why we self-host our analytics')
        })

        await test.step('APP-PAGES-CRUD-041: a form bound to a different table does not inherit the page record', async () => {
          const authorForm = page.locator('#author-profile-form')
          await expect(authorForm.locator('[name="slug"]')).toHaveValue('')
          await expect(authorForm.locator('[name="name"]')).toHaveValue('')
        })

        await test.step('APP-PAGES-CRUD-039: the nested edit form opens with the page record values', async () => {
          const editForm = page.locator('#edit-post-form')
          await expect(editForm.locator('[name="title"]')).toHaveValue(
            'Why we self-host our analytics'
          )
          await expect(editForm.locator('[name="slug"]')).toHaveValue(
            'why-we-self-host-our-analytics'
          )
          await expect(editForm.locator('[name="excerpt"]')).toHaveValue(
            'Owning the numbers turned out to be cheaper than renting them.'
          )
        })

        await test.step('APP-PAGES-CRUD-040: saving updates the page record instead of creating one', async () => {
          const editForm = page.locator('#edit-post-form')
          await editForm.locator('[name="title"]').fill('Why we moved our analytics in-house')
          await editForm.locator('button[type="submit"]').click()
          await expect
            .poll(async () => {
              const res = await page.request.get('/api/tables/posts/records')
              if (!res.ok()) return []
              const body = (await res.json()) as {
                records?: ReadonlyArray<{ fields?: { title?: string } }>
              }
              return (body.records ?? []).map((record) => record.fields?.title)
            })
            .toEqual(['Why we moved our analytics in-house'])
        })
      }

      {
        const { form } =
          await test.step('APP-PAGES-CRUD-PRUNING-REGRESSION: a manager reviews a report through a single-record form that carries only what they may read', async () => {
            await startServerWithSchema(hrReviewSchema, { freshDatabase: true })
            const { user: manager } = await createAuthenticatedMember(HR_MANAGER)
            await seedHrReviews(executeQuery, manager.id)
            const form = page.locator('#employee-review-form')

            return { form }
          })

        await test.step('APP-PAGES-CRUD-043: the form prefills the readable fields and the page carries no restricted value', async () => {
          const html = await (await page.request.get('/employees/1/review')).text()
          expect(html).not.toContain('187500')
          expect(html).not.toContain('Flagged for a retention bonus in Q3')
          await page.goto('/employees/1/review')
          await waitForIslandReady(page)
          const islandProps =
            (await page.locator('[data-island="crud-form"]').getAttribute('data-island-props')) ??
            ''
          expect(islandProps).not.toContain('187500')
          expect(islandProps).not.toContain('Flagged for a retention bonus in Q3')
          await expect(form.locator('[name="name"]')).toHaveValue('Jordan Pike')
          await expect(form.locator('[name="job_title"]')).toHaveValue('Staff engineer')
        })

        await test.step('APP-PAGES-CRUD-046: a column the form does not list is not in the page', async () => {
          const html = await (await page.request.get('/employees/1/review')).text()
          expect(html).not.toContain('ext. 4417')
        })

        await test.step('APP-PAGES-CRUD-048: a record the row-level rule hides puts none of it in the page', async () => {
          const html = await (await page.request.get('/employees/2/review')).text()
          expect(html).not.toContain('Riley Chen')
          expect(html).not.toContain('Product designer')
          expect(html).not.toContain('142000')
        })

        await test.step('APP-PAGES-CRUD-047: saving leaves the restricted fields unchanged', async () => {
          await page.goto('/employees/1/review')
          await waitForIslandReady(page)
          await expect(form.locator('[name="job_title"]')).toHaveValue('Staff engineer')
          await form.locator('[name="job_title"]').fill('Principal engineer')
          await form.locator('button[type="submit"]').click()
          await createAuthenticatedAdmin(HR_ADMIN)
          await expect
            .poll(
              async () => {
                const res = await page.request.get('/api/tables/employees/records/1')
                if (!res.ok()) return undefined
                const body = (await res.json()) as { fields?: Record<string, unknown> }
                return body.fields
              },
              { timeout: 10_000 }
            )
            .toMatchObject({
              job_title: 'Principal engineer',
              salary: 187_500,
              performance_notes: 'Flagged for a retention bonus in Q3',
            })
        })

        await test.step('APP-PAGES-CRUD-044: an admin sees the restricted fields filled in', async () => {
          await page.goto('/employees/1/review')
          await waitForIslandReady(page)
          await expect(form.locator('[name="salary"]')).toHaveValue('187500')
          await expect(form.locator('[name="performance_notes"]')).toHaveValue(
            'Flagged for a retention bonus in Q3'
          )
        })

        await test.step('APP-PAGES-CRUD-045: a visitor the table read permission refuses gets the page without the record', async () => {
          await createAuthenticatedViewer({
            email: 'sam.intern@example.com',
            password: 'ViewerPass123!',
            name: 'Sam Intern',
          })
          const response = await page.request.get('/employees/1/review')
          expect(response.status()).toBe(200)
          const html = await response.text()
          expect(html).not.toContain('Jordan Pike')
          expect(html).not.toContain('187500')
        })
      }

      {
        await test.step('APP-PAGES-CRUD-DESK-REGRESSION: an editor saves a post from its edit page with its date, cover, author and tags intact', async () => {
          await startServerWithSchema(
            postDeskApp([
              { field: 'title', label: 'Title' },
              { field: 'cover', label: 'Cover image' },
              { field: 'publish_at', label: 'Publish at' },
              { field: 'author', label: 'Author' },
              { field: 'tags', label: 'Tags' },
            ]),
            { freshDatabase: true }
          )
          await createAuthenticatedAdmin()
          await executeQuery(POST_DESK_ROWS)
          await tagPost(page)
          await page.goto('/admin/posts/1/edit')
          await waitForIslandReady(page)
        })

        await test.step('APP-PAGES-CRUD-051: the author is changed to Jonas', async () => {
          await chooseAuthor(page, 'Jonas Richter')
        })

        await test.step('APP-PAGES-CRUD-049: the date left empty does not block the save', async () => {
          await page.getByLabel('Title').fill('The first five minutes are the whole product')
          await page.getByRole('button', { name: 'Save' }).click()
          await expect
            .poll(async () => (await executeQuery('SELECT title FROM posts WHERE id = 1')).rows[0])
            .toEqual({ title: 'The first five minutes are the whole product' })
        })

        await test.step('APP-PAGES-CRUD-050: the cover is kept', async () => {
          const { rows } = await executeQuery('SELECT cover, author FROM posts WHERE id = 1')
          expect(rows[0]).toEqual({ cover: 'cover-first-five.png', author: 2 })
        })

        await test.step('APP-PAGES-CRUD-052: the tags are kept', async () => {
          expect(await tagIdsOfPost(page)).toEqual(['1'])
        })
      }

      {
        await test.step('APP-PAGES-CRUD-DESK-REGRESSION-2: an editor opens a post with its author and tags shown, and saves it with the tags intact', async () => {
          await startServerWithSchema(
            postDeskApp([
              { field: 'title', label: 'Title' },
              { field: 'author', label: 'Author' },
              { field: 'tags', label: 'Tags' },
            ]),
            { freshDatabase: true }
          )
          await createAuthenticatedAdmin()
          await executeQuery(POST_DESK_ROWS)
          await executeQuery("INSERT INTO tags (id, name) VALUES (3, 'Databases')")
          const tagged = await page.request.patch('/api/tables/posts/records/1', {
            data: { fields: { tags: [1, 2, 3] } },
          })
          expect(tagged.ok(), await tagged.text()).toBe(true)
          await page.goto('/admin/posts/1/edit')
          await waitForIslandReady(page)
          await expect(page.getByLabel('Title')).toHaveValue('The first five minutes')
        })

        await test.step('APP-PAGES-CRUD-056: the author is shown by name', async () => {
          await expect(page.getByRole('combobox', { name: 'Author' })).toHaveValue(
            'Mireille Baptiste'
          )
        })

        await test.step('APP-PAGES-CRUD-055: the three tags are shown, and kept by a save that leaves them untouched', async () => {
          const form = page.locator('form')
          await expect(form.getByText('3 of 5 linked')).toBeVisible()
          for (const name of ['Engineering', 'Self-hosting', 'Databases']) {
            await expect(form.getByRole('button', { name: `Remove ${name}` })).toBeVisible()
          }
          await page.getByLabel('Title').fill('The first five minutes are the whole product')
          await page.getByRole('button', { name: 'Save' }).click()
          await expect
            .poll(async () => (await executeQuery('SELECT title FROM posts WHERE id = 1')).rows[0])
            .toEqual({ title: 'The first five minutes are the whole product' })
          expect([...(await tagIdsOfPost(page))].sort()).toEqual(['1', '2', '3'])
        })
      }

      {
        await test.step('APP-PAGES-CRUD-NATIVE-SAVE-REGRESSION: an edit form saved without scripts runs the records API write', async () => {
          await startServerWithSchema(ordersDeskApp, { freshDatabase: true })
          await createAuthenticatedAdmin()
          await executeQuery(
            "INSERT INTO orders (id, customer, status, amount) VALUES (1, 'Brightwater Café', 'open', 180), (2, 'Harbour Books', 'fulfilled', 75)"
          )
        })

        await test.step('APP-PAGES-CRUD-053: saving an edit form without scripts fires the record automations an API edit fires', async () => {
          const saved = await request.post('/api/tables/orders/records/1/update', {
            form: { amount: '250', _redirect: '/orders' },
            maxRedirects: 0,
          })
          expect(saved.status()).toBe(302)
          await expect
            .poll(async () => (await executeQuery('SELECT note FROM order_log')).rows)
            .toEqual([{ note: 'order 1 now 250' }])
        })

        await test.step('APP-PAGES-CRUD-054: saving an edit form without scripts is refused on a record a lock rule of its table has locked, with the rule’s message, and the record keeps its values', async () => {
          const refused = await request.post('/api/tables/orders/records/2/update', {
            form: { amount: '9', _redirect: '/orders' },
            maxRedirects: 0,
          })
          expect(refused.status()).toBe(400)
          expect(await refused.json()).toMatchObject({
            code: 'VALIDATION_ERROR',
            message: 'A fulfilled order can no longer be changed.',
            field: 'amount',
            rule: 'order-frozen-once-fulfilled',
          })
          const { rows } = await executeQuery('SELECT amount FROM orders WHERE id = 2')
          expect(Number(rows[0]?.amount)).toBe(75)
        })
      }

      {
        const { everyField } =
          await test.step('APP-PAGES-CRUD-DESK-REGRESSION-3: an editor clears a post date, reading time, section, author and tags on purpose, and nothing else moves', async () => {
            const everyField = [
              { field: 'title', label: 'Title' },
              { field: 'publish_at', label: 'Publish at' },
              { field: 'reading_minutes', label: 'Reading time' },
              { field: 'section', label: 'Section' },
              { field: 'author', label: 'Author' },
              { field: 'tags', label: 'Tags' },
            ]
            await startServerWithSchema(postDeskApp(everyField), { freshDatabase: true })
            await createAuthenticatedAdmin()

            return { everyField }
          })

        await test.step('APP-PAGES-CRUD-057: clearing an optional date on an edit form and saving stores it empty', async () => {
          const body = await clearOnDesk(page, executeQuery, 'Publish at')
          expectClearMarkPosted(body, 'publish_at')
          await expect
            .poll(async () => (await storedPost(page))['title'])
            .toBe('The first five minutes are the whole product')
          expect(isCleared((await storedPost(page))['publish_at'])).toBe(true)
        })

        await test.step('APP-PAGES-CRUD-063: clearing one field leaves every field the reader did not clear as it was, and a required field offers no Clear control', async () => {
          const fields = await storedPost(page)
          expect(fields['reading_minutes']).toBe(7)
          expect(fields['section']).toBe('Essay')
          expect(String(fields['author'])).toBe('1')
          expect([...(await tagIdsOfPost(page))].sort()).toEqual(['1', '2'])
          await page.goto('/admin/posts/1/edit')
          await waitForIslandReady(page)
          await expect(page.getByRole('button', { name: 'Clear Title' })).toHaveCount(0)
          await expect(page.getByRole('button', { name: 'Clear Publish at' })).toHaveCount(0)
        })

        await test.step('APP-PAGES-CRUD-058: clearing an optional number on an edit form and saving stores it empty', async () => {
          await page.getByRole('button', { name: 'Clear Reading time' }).click()
        })

        await test.step('APP-PAGES-CRUD-059: clearing an optional choice on an edit form and saving stores it empty', async () => {
          await page.getByRole('button', { name: 'Clear Section' }).click()
        })

        await test.step('APP-PAGES-CRUD-060: clearing a many-to-one field on an edit form and saving unlinks the record', async () => {
          await page.getByRole('button', { name: 'Clear Author' }).click()
        })

        await test.step('APP-PAGES-CRUD-061: clearing a many-to-many field on an edit form and saving removes every link', async () => {
          await page.getByRole('button', { name: 'Clear Tags' }).click()
          await page.getByRole('button', { name: 'Save' }).click()
          await expect
            .poll(async () => {
              const fields = await storedPost(page)
              return ['reading_minutes', 'section', 'author', 'tags'].filter(
                (name) => !isCleared(fields[name])
              )
            })
            .toEqual([])
        })

        await test.step('APP-PAGES-CRUD-064: the records API clears a field on the clear marker or on null, and keeps a field posted empty without the marker', async () => {
          await fillPost(page)
          const posted = await page.request.post('/api/tables/posts/records/1/update', {
            form: {
              publish_at: '',
              publish_at__clear: '1',
              reading_minutes: '',
              _redirect: '/admin/posts/1/edit',
            },
            maxRedirects: 0,
          })
          expect(posted.status()).toBe(302)
          const afterForm = await storedPost(page)
          expect(isCleared(afterForm['publish_at'])).toBe(true)
          expect(afterForm['reading_minutes']).toBe(7)
          const patched = await page.request.patch('/api/tables/posts/records/1', {
            data: { fields: { reading_minutes: null } },
          })
          expect(patched.ok(), await patched.text()).toBe(true)
          expect(isCleared((await storedPost(page))['reading_minutes'])).toBe(true)
        })

        await test.step('APP-PAGES-CRUD-062: clearing a date, a number, a choice and both links on a scripted save sends null for each and stores them empty', async () => {
          await startServerWithSchema(postDeskApp(everyField, { autoSave: { saveMode: 'auto' } }))
          await createAuthenticatedAdmin()
          // The database carries over from the steps above: the post, its authors
          // and its tags are on record, the author cleared by -060. Link it again.
          await executeQuery('UPDATE posts SET author = 1 WHERE id = 1')
          await fillPost(page)
          const sent: Record<string, unknown>[] = []
          page.on('request', (request) => {
            if (request.method() !== 'PATCH' || !request.url().endsWith('/posts/records/1')) return
            const body = request.postDataJSON() as { fields?: Record<string, unknown> } | null
            if (body?.fields !== undefined) sent.push(body.fields)
          })
          await page.goto('/admin/posts/1/edit')
          await waitForIslandReady(page)
          for (const label of ['Publish at', 'Reading time', 'Section', 'Author', 'Tags']) {
            await page.getByRole('button', { name: `Clear ${label}` }).click()
          }
          const cleared = ['publish_at', 'reading_minutes', 'section', 'author', 'tags']
          await expect
            .poll(() => cleared.filter((name) => !sent.some((fields) => fields[name] === null)))
            .toEqual([])
          await expect
            .poll(async () => {
              const fields = await storedPost(page)
              return cleared.filter((name) => !isCleared(fields[name]))
            })
            .toEqual([])
        })
      }

      {
        await test.step('APP-PAGES-CRUD-LINK-SCOPE-REGRESSION: a member edits a project whose form shows only the labels she may read, and the hidden label survives her save', async () => {
          await startServerWithSchema(labelledProjectDeskApp, { freshDatabase: true })
          await createAuthenticatedAdmin({ email: 'admin@studio.example' })
          await executeQuery([
            "INSERT INTO labels (id, name, owner_id, visibility) VALUES (1, 'Roadmap', 'nobody', 'team'), (2, 'Hiring', 'nobody', 'team'), (3, 'Acquisition talks', 'theo', 'private')",
            "INSERT INTO projects (id, title) VALUES (1, 'Studio rebrand')",
          ])
          const linked = await page.request.patch('/api/tables/projects/records/1', {
            data: { fields: { labels: [1, 2, 3] } },
          })
          expect(linked.ok(), await linked.text()).toBe(true)
          await createAuthenticatedMember({ email: 'maya@studio.example' })
        })

        await test.step('APP-PAGES-CRUD-065: an edit form opens with only the links its reader may read, and saving it untouched keeps the hidden ones', async () => {
          await page.goto('/projects/1/edit')
          await waitForIslandReady(page)
          const form = page.locator('form')
          await expect(form.getByText('2 of 5 linked')).toBeVisible()
          await expect(form.getByRole('button', { name: /^Remove / })).toHaveCount(2)
          await page.getByLabel('Title').fill('Studio rebrand, phase two')
          await page.getByRole('button', { name: 'Save' }).click()
          await expect
            .poll(
              async () => (await executeQuery('SELECT title FROM projects WHERE id = 1')).rows[0]
            )
            .toEqual({ title: 'Studio rebrand, phase two' })
          const kept = await executeQuery('SELECT COUNT(*) AS n FROM projects_labels')
          expect(Number(kept.rows[0]?.n)).toBe(3)
        })
      }

      {
        await test.step('APP-PAGES-CRUD-LINK-SCOPE-REGRESSION-2: a member edits a project filed under a label she may not read, never sees its name, and keeps it filed there', async () => {
          await startServerWithSchema(primaryLabelDeskApp, { freshDatabase: true })
          await createAuthenticatedAdmin({ email: 'admin@studio.example' })
          await executeQuery([
            "INSERT INTO labels (id, name, owner_id, visibility) VALUES (1, 'Roadmap', 'nobody', 'team'), (3, 'Acquisition talks', 'theo', 'private')",
            "INSERT INTO projects (id, title, label) VALUES (1, 'Studio rebrand', 3), (2, 'Website refresh', 1)",
          ])
          await createAuthenticatedMember({ email: 'maya@studio.example' })
        })

        await test.step('APP-PAGES-CRUD-067: an edit form never names a many-to-one link its reader may not read, and saving it untouched keeps the link', async () => {
          await page.goto('/projects/1/edit')
          await waitForIslandReady(page)
          expect(await page.content()).not.toContain('Acquisition talks')
          await page.getByLabel('Title').fill('Studio rebrand, phase two')
          await page.getByRole('button', { name: 'Save' }).click()
          await expect
            .poll(
              async () =>
                (await executeQuery('SELECT title, label FROM projects WHERE id = 1')).rows[0]
            )
            .toEqual({ title: 'Studio rebrand, phase two', label: 3 })
        })
      }

      {
        const { bob, alice } =
          await test.step('APP-PAGES-CRUD-NATIVE-SAVE-REGRESSION-2: a member cannot carry a shared document out of reach through a field she may not write', async () => {
            await startServerWithSchema(sharedDocsDeskApp, { freshDatabase: true })
            const bob = await createAuthenticatedMember({ email: 'bob@team-docs.example' })
            const alice = await createAuthenticatedMember({ email: 'alice@team-docs.example' })
            await executeQuery(
              `INSERT INTO docs (id, title, owner_id, shared) VALUES
              (1, 'Brand guidelines', '${bob.user.id}', 'yes'),
              (2, 'Supplier contracts', '${bob.user.id}', 'yes')`
            )

            return { bob, alice }
          })

        await test.step('APP-PAGES-CRUD-066: saving an edit form without scripts is checked against the row it will write, so a field the role may not write cannot carry a record out of reach', async () => {
          const saved = await request.post('/api/tables/docs/records/1/update', {
            form: { title: 'Brand guidelines 2027', _redirect: '/docs' },
            maxRedirects: 0,
          })
          expect(saved.status()).toBe(302)
          const smuggled = await request.post('/api/tables/docs/records/2/update', {
            form: { shared: 'no', owner_id: alice.user.id, _redirect: '/docs' },
            maxRedirects: 0,
          })
          expect(smuggled.status()).toBe(404)
          const second = await executeQuery('SELECT owner_id, shared FROM docs WHERE id = 2')
          expect(second.rows[0]).toEqual({ owner_id: bob.user.id, shared: 'yes' })
        })
      }

      {
        await test.step('APP-PAGES-CRUD-LINK-SCOPE-REGRESSION-3: a member cannot file a project under a label she may not read by saving the form without scripts', async () => {
          await startServerWithSchema(primaryLabelDeskApp, { freshDatabase: true })
          await executeQuery([
            "INSERT INTO labels (id, name, owner_id, visibility) VALUES (1, 'Roadmap', 'nobody', 'team'), (2, 'Hiring', 'nobody', 'team'), (3, 'Acquisition talks', 'theo', 'private')",
            "INSERT INTO projects (id, title, label) VALUES (1, 'Studio rebrand', 1)",
          ])
          await createAuthenticatedMember({ email: 'maya@studio.example' })
        })

        await test.step('APP-PAGES-CRUD-069: saving an edit form without scripts that links a row its author may not read answers as a link to a missing row and keeps the stored link', async () => {
          const readable = await request.post('/api/tables/projects/records/1/update', {
            form: { label: '2', _redirect: '/projects' },
            maxRedirects: 0,
          })
          expect(readable.status()).toBe(302)
          const missing = await request.post('/api/tables/projects/records/1/update', {
            form: { label: '99', _redirect: '/projects' },
            maxRedirects: 0,
          })
          expect(missing.status()).toBe(400)
          const hidden = await request.post('/api/tables/projects/records/1/update', {
            form: { label: '3', _redirect: '/projects' },
            maxRedirects: 0,
          })
          expect(hidden.status()).toBe(missing.status())
          expect(await hidden.text()).toBe(await missing.text())
          const stored = await executeQuery('SELECT label FROM projects WHERE id = 1')
          expect(stored.rows[0]).toEqual({ label: 2 })
        })
      }

      {
        await test.step('APP-PAGES-CRUD-FIELD-STAMP-REGRESSION: a member edits a ticket through a form that offers only what she may write and names nothing she may not read', async () => {
          await startServerWithSchema(supportDeskEditApp, { freshDatabase: true })
          await executeQuery(SUPPORT_TICKET)
          await createAuthenticatedMember({ email: 'omar@support-desk.example' })
        })

        await test.step('APP-PAGES-CRUD-072: an update form offers a control only for a field its reader may write and names no field she may not read', async () => {
          const html = await (await page.request.get('/tickets/1/edit')).text()
          expect(html).toMatch(serverDrawnControl('subject'))
          for (const leak of ['escalation_tier', 'Escalation tier', 'Code Crimson', 'Code Amber']) {
            expect(html).not.toContain(leak)
          }
          expect(html).not.toMatch(serverDrawnControl('status'))
          await page.goto('/tickets/1/edit')
          await waitForIslandReady(page)
          await expect(page.locator('#ticket-edit-form [name="status"]')).toHaveCount(0)
          await createAuthenticatedAdmin({ email: 'ines@support-desk.example' })
          const adminHtml = await (await page.request.get('/tickets/1/edit')).text()
          expect(adminHtml).toMatch(serverDrawnControl('status'))
          expect(adminHtml).toMatch(serverDrawnControl('escalation_tier'))
        })
      }

      {
        await test.step("APP-PAGES-CRUD-FILTER-BINDING-REGRESSION: a visitor edits a project's budget from the project page, and the other project's budget stays as it was", async () => {
          await startServerWithSchema(projectBudgetFormApp, { freshDatabase: true })
          await page.context().clearCookies()
          await executeQuery(PROJECT_BUDGET_ROWS)
        })

        await test.step('APP-PAGES-CRUD-073: the form bound by a filter opens with its own budget and saves over it alone', async () => {
          await page.goto('/projects/1')
          await waitForIslandReady(page)
          await expect(page.locator('#budget-form [name="amount"]')).toHaveValue(/^111(\.0+)?$/)
          await page.locator('#budget-form [name="amount"]').fill('150')
          await page.locator('#budget-form button[type="submit"]').click()
          await page.waitForLoadState('load')
          await expect.poll(() => budgetsByProject(executeQuery)).toEqual({ '1': 150, '2': 222 })
        })
      }

      {
        await test.step('APP-PAGES-CRUD-093: an edit form carries no value for a link into a table its reader may not read, and saving it keeps that link', async () => {
          await startServerWithSchema(quoteSuppliersFormApp, { freshDatabase: true })
          await createAuthenticatedAdmin({ email: 'admin@atelier-nord.example' })
          await executeQuery([
            "INSERT INTO suppliers (id, name) VALUES (1, 'Scierie du Hainaut'), (2, 'Bois Durand')",
            "INSERT INTO quotes (id, reference) VALUES (1, 'DV-2026-0142')",
          ])
          const linked = await page.request.patch('/api/tables/quotes/records/1', {
            data: { fields: { suppliers: [1, 2] } },
          })
          expect(linked.ok(), await linked.text()).toBe(true)
          await createAuthenticatedMember({ email: 'hugo@atelier-nord.example' })
          await page.goto('/quotes/1/edit')
          await waitForIslandReady(page)
          const islandProps = JSON.parse(
            (await page.locator('[data-island="crud-form"]').getAttribute('data-island-props')) ??
              '{}'
          ) as { readonly record?: Readonly<Record<string, unknown>> }
          expect(islandProps.record?.['reference']).toBe('DV-2026-0142')
          expect(islandProps.record).not.toHaveProperty('suppliers')
          await page.getByLabel('Reference').fill('DV-2026-0142-B')
          await page.getByRole('button', { name: 'Save' }).click()
          await expect
            .poll(
              async () => (await executeQuery('SELECT reference FROM quotes WHERE id = 1')).rows[0]
            )
            .toEqual({ reference: 'DV-2026-0142-B' })
          const kept = await executeQuery('SELECT COUNT(*) AS n FROM quotes_suppliers')
          expect(Number(kept.rows[0]?.n)).toBe(2)
        })
      }

      {
        await test.step('APP-PAGES-CRUD-112: an edit form draws a field a lock rule keeps from changing as disabled with the rule message, and a refused save shows that message beside the field it names', async () => {
          await startServerWithSchema(ordersEditDeskApp, { freshDatabase: true })
          await createAuthenticatedAdmin()
          await executeQuery(ORDER_ROWS)
          await page.goto('/orders/2/edit')
          await waitForIslandReady(page)
          await expect(page.locator('form#edit-order-form [name="customer"]')).toHaveValue(
            'Harbour Books'
          )
          await expect(page.locator('[name="customer"]')).toBeDisabled()
          await expect(page.locator('[name="amount"]')).toBeDisabled()
          await expect(fieldBox(page, 'customer')).toContainText(ORDER_FROZEN_MESSAGE)
          await expect(fieldBox(page, 'amount')).toContainText(ORDER_FROZEN_MESSAGE)
          await expect(page.getByRole('combobox', { name: 'Status' })).toBeEnabled()
          await expect(fieldBox(page, 'status')).not.toContainText(ORDER_FROZEN_MESSAGE)

          await page.goto('/orders/1/edit')
          await waitForIslandReady(page)
          await expect(page.locator('[name="amount"]')).toBeEnabled()
          await executeQuery("UPDATE orders SET status = 'fulfilled' WHERE id = 1")
          await page.locator('[name="amount"]').fill('250')
          await page.locator('#edit-order-form button[type="submit"]').click()
          const amountError = page.locator('[data-slot="field-error"][data-error="amount"]')
          await expect(amountError).toHaveText(ORDER_FROZEN_MESSAGE)
          await expect(page.locator('[name="amount"]')).toHaveAttribute('aria-invalid', 'true')
          const { rows } = await executeQuery('SELECT amount FROM orders WHERE id = 1')
          expect(Number(rows[0]?.amount)).toBe(180)
        })

        await test.step('APP-PAGES-CRUD-113: an edit form offers, for a field a transition rule moves, only the values the record may move to', async () => {
          await executeQuery("UPDATE orders SET status = 'open' WHERE id = 1")
          await page.goto('/orders/1/edit')
          await waitForIslandReady(page)
          const status = page.getByRole('combobox', { name: 'Status' })
          await expect(status).toBeEnabled()
          await status.click()
          const listbox = page.getByRole('listbox')
          await expect(listbox.getByRole('option', { name: 'packed', exact: true })).toBeVisible()
          await expect(
            listbox.getByRole('option', { name: 'cancelled', exact: true })
          ).toBeVisible()
          await expect(listbox.getByRole('option', { name: 'open', exact: true })).toBeVisible()
          await expect(listbox.getByRole('option', { name: 'fulfilled', exact: true })).toHaveCount(
            0
          )
        })
      }
    }
  )

  test(
    'APP-PAGES-CRUD-049: saving a single-record form that leaves an optional date empty saves the fields that changed',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the editor on a draft that has no publish date yet
      await startServerWithSchema(
        postDeskApp([
          { field: 'title', label: 'Title' },
          { field: 'publish_at', label: 'Publish at' },
        ])
      )
      await createAuthenticatedAdmin()
      await openPostDesk(page, executeQuery)

      // WHEN: they retitle it, leave Publish at empty, and press Save
      await page.getByLabel('Title').fill('The first five minutes are the whole product')
      await page.getByRole('button', { name: 'Save' }).click()

      // THEN: the new title is stored, and the date stays empty
      await expect
        .poll(async () => (await executeQuery('SELECT title FROM posts WHERE id = 1')).rows[0])
        .toEqual({ title: 'The first five minutes are the whole product' })
      const { rows } = await executeQuery('SELECT publish_at FROM posts WHERE id = 1')
      expect(rows[0]?.publish_at ?? null).toBeNull()
    }
  )

  test(
    'APP-PAGES-CRUD-050: saving a single-record form without choosing a new file keeps the record attachment',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the editor on a post that already has its cover
      await startServerWithSchema(
        postDeskApp([
          { field: 'title', label: 'Title' },
          { field: 'cover', label: 'Cover image' },
        ])
      )
      await createAuthenticatedAdmin()
      await openPostDesk(page, executeQuery)

      // WHEN: they retitle it without touching the cover, and press Save
      await page.getByLabel('Title').fill('The first five minutes are the whole product')
      await page.getByRole('button', { name: 'Save' }).click()

      // THEN: the new title is stored (positive control: the save went through)
      await expect
        .poll(async () => (await executeQuery('SELECT title FROM posts WHERE id = 1')).rows[0])
        .toEqual({ title: 'The first five minutes are the whole product' })

      // AND: the cover is still the file it was
      const { rows } = await executeQuery('SELECT cover FROM posts WHERE id = 1')
      expect(rows[0]?.cover).toBe('cover-first-five.png')
    }
  )

  test(
    'APP-PAGES-CRUD-051: a single-record form saves the author chosen in its many-to-one field',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the editor on a post written by Mireille
      await startServerWithSchema(
        postDeskApp([
          { field: 'title', label: 'Title' },
          { field: 'author', label: 'Author' },
        ])
      )
      await createAuthenticatedAdmin()
      await openPostDesk(page, executeQuery)

      // WHEN: they give it to Jonas and press Save
      await chooseAuthor(page, 'Jonas Richter')
      await page.getByRole('button', { name: 'Save' }).click()

      // THEN: the post is linked to Jonas's record
      await expect
        .poll(async () => (await executeQuery('SELECT author FROM posts WHERE id = 1')).rows[0])
        .toEqual({ author: 2 })
    }
  )

  test(
    'APP-PAGES-CRUD-052: a single-record form with an untouched many-to-many field saves and keeps the links',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the editor on a post tagged Engineering
      await startServerWithSchema(
        postDeskApp([
          { field: 'title', label: 'Title' },
          { field: 'tags', label: 'Tags' },
        ])
      )
      await createAuthenticatedAdmin()
      await executeQuery(POST_DESK_ROWS)
      await tagPost(page)
      await page.goto('/admin/posts/1/edit')
      await waitForIslandReady(page)

      // WHEN: they retitle it without touching the tags, and press Save
      const saved = page.waitForResponse((r) => r.request().method() === 'PATCH')
      await page.getByLabel('Title').fill('The first five minutes are the whole product')
      await page.getByRole('button', { name: 'Save' }).click()

      // THEN: the save is answered as a save, not as a missing record
      expect((await saved).status()).not.toBe(404)

      // AND: the title is stored and the post is still tagged Engineering
      await expect
        .poll(async () => (await executeQuery('SELECT title FROM posts WHERE id = 1')).rows[0])
        .toEqual({ title: 'The first five minutes are the whole product' })
      expect(await tagIdsOfPost(page)).toEqual(['1'])
    }
  )

  /**
   * APP-PAGES-CRUD-055 / -056 — the same desk, read rather than saved. A post's Tags control counts
   * the links the record holds and draws a chip for each: CRUD-052 proves the save keeps the links,
   * these prove the page shows them.
   */
  test(
    'APP-PAGES-CRUD-055: a single-record form opens with the links its many-to-many field already holds, and saving it untouched keeps them',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the editor on a post tagged Engineering, Self-hosting and Databases
      await startServerWithSchema(
        postDeskApp([
          { field: 'title', label: 'Title' },
          { field: 'tags', label: 'Tags' },
        ])
      )
      await createAuthenticatedAdmin()
      await executeQuery(POST_DESK_ROWS)
      await executeQuery("INSERT INTO tags (id, name) VALUES (3, 'Databases')")
      const tagged = await page.request.patch('/api/tables/posts/records/1', {
        data: { fields: { tags: [1, 2, 3] } },
      })
      expect(tagged.ok(), await tagged.text()).toBe(true)
      expect(await tagIdsOfPost(page)).toEqual(['1', '2', '3'])

      // WHEN: they open the post's edit page
      await page.goto('/admin/posts/1/edit')
      await waitForIslandReady(page)

      // THEN (control): the form is bound to the post
      await expect(page.getByLabel('Title')).toHaveValue('The first five minutes')

      // AND: the Tags control counts the three links against its ceiling of five...
      const form = page.locator('form')
      await expect(form.getByText('3 of 5 linked')).toBeVisible()

      // ...and shows each linked tag by its name, removable
      for (const name of ['Engineering', 'Self-hosting', 'Databases']) {
        await expect(form.getByRole('button', { name: `Remove ${name}` })).toBeVisible()
      }
      await expect(form.getByRole('button', { name: /^Remove / })).toHaveCount(3)

      // WHEN: they retitle it without touching the tags, and press Save
      await page.getByLabel('Title').fill('The first five minutes are the whole product')
      await page.getByRole('button', { name: 'Save' }).click()

      // THEN: the title is stored, and the post still links the same three tags
      await expect
        .poll(async () => (await executeQuery('SELECT title FROM posts WHERE id = 1')).rows[0])
        .toEqual({ title: 'The first five minutes are the whole product' })
      expect([...(await tagIdsOfPost(page))].sort()).toEqual(['1', '2', '3'])
    }
  )

  test(
    'APP-PAGES-CRUD-056: a single-record form opens with its many-to-one field showing the linked record by name',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the editor on a post written by Mireille
      await startServerWithSchema(
        postDeskApp([
          { field: 'title', label: 'Title' },
          { field: 'author', label: 'Author' },
        ])
      )
      await createAuthenticatedAdmin()

      // WHEN: they open the post's edit page (the helper asserts the title prefill)
      await openPostDesk(page, executeQuery)

      // THEN: the Author control reads the author's name, never the bare key
      await expect(page.getByRole('combobox', { name: 'Author' })).toHaveValue('Mireille Baptiste')
    }
  )

  test(
    'APP-PAGES-CRUD-057: clearing an optional date on an edit form and saving stores it empty',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the editor on a post scheduled to publish on 1 October
      await startServerWithSchema(
        postDeskApp([
          { field: 'title', label: 'Title' },
          { field: 'publish_at', label: 'Publish at' },
        ])
      )
      await createAuthenticatedAdmin()

      // WHEN: they press "Clear Publish at", retitle the post and press Save
      const body = await clearOnDesk(page, executeQuery, 'Publish at')

      // THEN: the save carries the clear marker for the date
      expectClearMarkPosted(body, 'publish_at')

      // AND: the new title is stored (the save went through)...
      await expect
        .poll(async () => (await storedPost(page))['title'])
        .toBe('The first five minutes are the whole product')

      // ...and the records API reads the post back with no publish date
      expect(isCleared((await storedPost(page))['publish_at'])).toBe(true)
    }
  )

  test(
    'APP-PAGES-CRUD-058: clearing an optional number on an edit form and saving stores it empty',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the editor on a post estimated at a seven-minute read
      await startServerWithSchema(
        postDeskApp([
          { field: 'title', label: 'Title' },
          { field: 'reading_minutes', label: 'Reading time' },
        ])
      )
      await createAuthenticatedAdmin()

      // WHEN: they press "Clear Reading time", retitle the post and press Save
      const body = await clearOnDesk(page, executeQuery, 'Reading time')

      // THEN: the save carries the clear marker for the number
      expectClearMarkPosted(body, 'reading_minutes')

      // AND: the new title is stored, and the reading time reads back empty
      await expect
        .poll(async () => (await storedPost(page))['title'])
        .toBe('The first five minutes are the whole product')
      expect(isCleared((await storedPost(page))['reading_minutes'])).toBe(true)
    }
  )

  test(
    'APP-PAGES-CRUD-059: clearing an optional choice on an edit form and saving stores it empty',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the editor on a post filed under Essay
      await startServerWithSchema(
        postDeskApp([
          { field: 'title', label: 'Title' },
          { field: 'section', label: 'Section' },
        ])
      )
      await createAuthenticatedAdmin()

      // WHEN: they press "Clear Section", retitle the post and press Save
      const body = await clearOnDesk(page, executeQuery, 'Section')

      // THEN: the save carries the clear marker for the choice
      expectClearMarkPosted(body, 'section')

      // AND: the new title is stored, and the post is filed under no section
      await expect
        .poll(async () => (await storedPost(page))['title'])
        .toBe('The first five minutes are the whole product')
      expect(isCleared((await storedPost(page))['section'])).toBe(true)
    }
  )

  test(
    'APP-PAGES-CRUD-060: clearing a many-to-one field on an edit form and saving unlinks the record',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the editor on a post written by Mireille
      await startServerWithSchema(
        postDeskApp([
          { field: 'title', label: 'Title' },
          { field: 'author', label: 'Author' },
        ])
      )
      await createAuthenticatedAdmin()

      // WHEN: they press "Clear Author", retitle the post and press Save
      const body = await clearOnDesk(page, executeQuery, 'Author')

      // THEN: the save carries the clear marker for the link
      expectClearMarkPosted(body, 'author')

      // AND: the new title is stored, and the post links no author
      await expect
        .poll(async () => (await storedPost(page))['title'])
        .toBe('The first five minutes are the whole product')
      expect(isCleared((await storedPost(page))['author'])).toBe(true)
    }
  )

  test(
    'APP-PAGES-CRUD-061: clearing a many-to-many field on an edit form and saving removes every link',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the editor on a post tagged Engineering and Self-hosting
      await startServerWithSchema(
        postDeskApp([
          { field: 'title', label: 'Title' },
          { field: 'tags', label: 'Tags' },
        ])
      )
      await createAuthenticatedAdmin()

      // WHEN: they press "Clear Tags", retitle the post and press Save
      const body = await clearOnDesk(page, executeQuery, 'Tags')

      // THEN: the save carries the clear marker for the links
      expectClearMarkPosted(body, 'tags')

      // AND: the new title is stored, and the post is tagged with nothing
      await expect
        .poll(async () => (await storedPost(page))['title'])
        .toBe('The first five minutes are the whole product')
      expect(await tagIdsOfPost(page)).toEqual([])
    }
  )

  test(
    'APP-PAGES-CRUD-062: clearing a date, a number, a choice and both links on a scripted save sends null for each and stores them empty',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the editor on a filled post, on a form that saves as it is edited
      // (the scripted path: each save is a JSON PATCH to the records API)
      await startServerWithSchema(
        postDeskApp(
          [
            { field: 'title', label: 'Title' },
            { field: 'publish_at', label: 'Publish at' },
            { field: 'reading_minutes', label: 'Reading time' },
            { field: 'section', label: 'Section' },
            { field: 'author', label: 'Author' },
            { field: 'tags', label: 'Tags' },
          ],
          { autoSave: { saveMode: 'auto' } }
        )
      )
      await createAuthenticatedAdmin()
      await executeQuery(POST_DESK_ROWS)
      await fillPost(page)
      const sent: Record<string, unknown>[] = []
      page.on('request', (request) => {
        if (request.method() !== 'PATCH' || !request.url().endsWith('/posts/records/1')) return
        const body = request.postDataJSON() as { fields?: Record<string, unknown> } | null
        if (body?.fields !== undefined) sent.push(body.fields)
      })
      await page.goto('/admin/posts/1/edit')
      await waitForIslandReady(page)
      await expect(page.getByLabel('Title')).toHaveValue('The first five minutes')

      // WHEN: they press the Clear control of each of the five optional fields
      for (const label of ['Publish at', 'Reading time', 'Section', 'Author', 'Tags']) {
        await page.getByRole('button', { name: `Clear ${label}` }).click()
      }

      // THEN: the saves sent an explicit null for every cleared field
      const cleared = ['publish_at', 'reading_minutes', 'section', 'author', 'tags']
      await expect
        .poll(() => cleared.filter((name) => !sent.some((fields) => fields[name] === null)))
        .toEqual([])

      // AND: the records API reads each of them back empty...
      await expect
        .poll(async () => {
          const fields = await storedPost(page)
          return cleared.filter((name) => !isCleared(fields[name]))
        })
        .toEqual([])

      // ...while the title nobody touched keeps its value
      expect((await storedPost(page))['title']).toBe('The first five minutes')
    }
  )

  test(
    'APP-PAGES-CRUD-063: clearing one field leaves every field the reader did not clear as it was, and a required field offers no Clear control',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the editor on a filled post, every clearable field on the form
      await startServerWithSchema(
        postDeskApp([
          { field: 'title', label: 'Title' },
          { field: 'publish_at', label: 'Publish at' },
          { field: 'reading_minutes', label: 'Reading time' },
          { field: 'section', label: 'Section' },
          { field: 'author', label: 'Author' },
          { field: 'tags', label: 'Tags' },
        ])
      )
      await createAuthenticatedAdmin()

      // WHEN: they clear the publish date only, retitle the post and press Save
      await clearOnDesk(page, executeQuery, 'Publish at')
      await expect
        .poll(async () => (await storedPost(page))['title'])
        .toBe('The first five minutes are the whole product')

      // THEN: the date is cleared...
      const fields = await storedPost(page)
      expect(isCleared(fields['publish_at'])).toBe(true)

      // ...and every field they did not clear keeps its value
      expect(fields['reading_minutes']).toBe(7)
      expect(fields['section']).toBe('Essay')
      expect(String(fields['author'])).toBe('1')
      expect([...(await tagIdsOfPost(page))].sort()).toEqual(['1', '2'])

      // AND: reopened, the required title offers no Clear control, and neither
      // does the date that now holds nothing; the reading time still offers one
      await page.goto('/admin/posts/1/edit')
      await waitForIslandReady(page)
      await expect(page.getByRole('button', { name: 'Clear Reading time' })).toBeVisible()
      await expect(page.getByRole('button', { name: 'Clear Title' })).toHaveCount(0)
      await expect(page.getByRole('button', { name: 'Clear Publish at' })).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-CRUD-064: the records API clears a field on the clear marker or on null, and keeps a field posted empty without the marker',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: a filled post and a signed-in editor
      await startServerWithSchema(
        postDeskApp([
          { field: 'title', label: 'Title' },
          { field: 'publish_at', label: 'Publish at' },
          { field: 'reading_minutes', label: 'Reading time' },
        ])
      )
      await createAuthenticatedAdmin()
      await executeQuery(POST_DESK_ROWS)
      await fillPost(page)

      // WHEN: a form is posted natively with the date marked cleared and the
      // reading time sent empty, unmarked
      const posted = await page.request.post('/api/tables/posts/records/1/update', {
        form: {
          publish_at: '',
          publish_at__clear: '1',
          reading_minutes: '',
          _redirect: '/admin/posts/1/edit',
        },
        maxRedirects: 0,
      })

      // THEN: the browser is sent on, the date is cleared, and the reading time is kept
      expect(posted.status()).toBe(302)
      const afterForm = await storedPost(page)
      expect(isCleared(afterForm['publish_at'])).toBe(true)
      expect(afterForm['reading_minutes']).toBe(7)

      // WHEN: the reading time is patched to null through the JSON API
      const patched = await page.request.patch('/api/tables/posts/records/1', {
        data: { fields: { reading_minutes: null } },
      })

      // THEN: it is cleared too
      expect(patched.ok(), await patched.text()).toBe(true)
      expect(isCleared((await storedPost(page))['reading_minutes'])).toBe(true)
    }
  )

  /**
   * APP-PAGES-CRUD-065 — an edit form opens with only the links its reader may
   * read. A project carries two team labels and a private label another member
   * owns; the form must neither name nor key the private one, and a save that
   * leaves the labels untouched must not unlink it either.
   */
  const labelledProjectDeskApp = {
    name: 'studio-desk',
    auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
    tables: [
      {
        id: 2,
        name: 'labels',
        fields: [
          { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
          { id: 2, name: 'owner_id', type: 'single-line-text' as const },
          { id: 3, name: 'visibility', type: 'single-line-text' as const },
        ],
        permissions: { read: 'authenticated' as const },
        rowLevelPermissions: {
          read: {
            when: {
              logic: 'or' as const,
              conditions: [
                { field: 'visibility', operator: 'eq' as const, value: 'team' },
                { field: 'owner_id', operator: 'eq' as const, value: '$currentUser.id' },
              ],
            },
          },
        },
      },
      {
        id: 1,
        name: 'projects',
        fields: [
          { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
          {
            id: 2,
            name: 'labels',
            type: 'relationship' as const,
            relatedTable: 'labels',
            relationType: 'many-to-many' as const,
            displayField: 'name',
            reciprocalField: 'projects',
            allowMultiple: true,
            maxLinked: 5,
          },
        ],
        permissions: { read: 'authenticated' as const, update: 'authenticated' as const },
      },
    ],
    pages: [
      {
        name: 'project-edit',
        path: '/projects/:id/edit',
        meta: { lang: 'en-US', title: 'Edit project', description: 'Edit a project' },
        components: [
          {
            type: 'form' as const,
            dataSource: { table: 'projects', mode: 'single' as const, param: 'id' },
            fields: [
              { field: 'title', label: 'Title' },
              { field: 'labels', label: 'Labels' },
            ],
            action: {
              type: 'crud' as const,
              operation: 'update' as const,
              table: 'projects',
              submitLabel: 'Save',
            },
          },
        ],
      },
    ],
  }

  test(
    'APP-PAGES-CRUD-065: an edit form opens with only the links its reader may read, and saving it untouched keeps the hidden ones',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a project labelled Roadmap and Hiring (team labels) and
      // Acquisition talks (a label Theo keeps private), linked by the admin
      await startServerWithSchema(labelledProjectDeskApp)
      await createAuthenticatedAdmin({ email: 'admin@studio.example' })
      await executeQuery([
        "INSERT INTO labels (id, name, owner_id, visibility) VALUES (1, 'Roadmap', 'nobody', 'team'), (2, 'Hiring', 'nobody', 'team'), (3, 'Acquisition talks', 'theo', 'private')",
        "INSERT INTO projects (id, title) VALUES (1, 'Studio rebrand')",
      ])
      const linked = await page.request.patch('/api/tables/projects/records/1', {
        data: { fields: { labels: [1, 2, 3] } },
      })
      expect(linked.ok(), await linked.text()).toBe(true)

      // WHEN: Maya, a member who may edit the project but not read the private
      // label, opens its edit page
      await createAuthenticatedMember({ email: 'maya@studio.example' })
      const html = await (await page.request.get('/projects/1/edit')).text()
      await page.goto('/projects/1/edit')
      await waitForIslandReady(page)

      // THEN (control): the form is bound to the project
      await expect(page.getByLabel('Title')).toHaveValue('Studio rebrand')

      // AND: the page names nothing of the private label, served or mounted
      expect(html).not.toContain('Acquisition talks')
      const islandProps =
        (await page.locator('[data-island="crud-form"]').getAttribute('data-island-props')) ?? ''
      expect(islandProps).not.toContain('Acquisition talks')

      // AND: the Labels control counts and shows the two team labels only
      const form = page.locator('form')
      await expect(form.getByText('2 of 5 linked')).toBeVisible()
      await expect(form.getByRole('button', { name: 'Remove Roadmap' })).toBeVisible()
      await expect(form.getByRole('button', { name: 'Remove Hiring' })).toBeVisible()
      await expect(form.getByRole('button', { name: /^Remove / })).toHaveCount(2)

      // WHEN: she retitles the project without touching the labels, and saves
      await page.getByLabel('Title').fill('Studio rebrand, phase two')
      await page.getByRole('button', { name: 'Save' }).click()
      await expect
        .poll(async () => (await executeQuery('SELECT title FROM projects WHERE id = 1')).rows[0])
        .toEqual({ title: 'Studio rebrand, phase two' })

      // THEN: the project still carries all three labels, the hidden one included
      const kept = await executeQuery('SELECT COUNT(*) AS n FROM projects_labels')
      expect(Number(kept.rows[0]?.n)).toBe(3)
    }
  )

  /**
   * APP-PAGES-CRUD-093 — a link to many records into a table its reader may
   * not read at all. The link is not hers to read, so it is not hers to see
   * as an empty list either: an empty list is an answer (nothing linked) and,
   * sent back by a save, an instruction. The form carries no value for the
   * field, and saving the form writes nothing to it.
   */
  const quoteSuppliersFormApp = {
    name: 'joinery-quote-desk',
    auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
    tables: [
      {
        id: 2,
        name: 'suppliers',
        fields: [{ id: 1, name: 'name', type: 'single-line-text' as const, required: true }],
        permissions: {
          read: ['admin'],
          create: ['admin'],
          update: ['admin'],
          delete: ['admin'],
        },
      },
      {
        id: 1,
        name: 'quotes',
        fields: [
          { id: 1, name: 'reference', type: 'single-line-text' as const, required: true },
          {
            id: 2,
            name: 'suppliers',
            type: 'relationship' as const,
            relatedTable: 'suppliers',
            relationType: 'many-to-many' as const,
            displayField: 'name',
            reciprocalField: 'quotes',
            allowMultiple: true,
            maxLinked: 5,
          },
        ],
        permissions: { read: 'authenticated' as const, update: 'authenticated' as const },
      },
    ],
    pages: [
      {
        name: 'quote-edit',
        path: '/quotes/:id/edit',
        meta: { lang: 'en-US', title: 'Edit quote', description: 'Edit a quote' },
        components: [
          {
            type: 'form' as const,
            dataSource: { table: 'quotes', mode: 'single' as const, param: 'id' },
            fields: [
              { field: 'reference', label: 'Reference' },
              { field: 'suppliers', label: 'Suppliers' },
            ],
            action: {
              type: 'crud' as const,
              operation: 'update' as const,
              table: 'quotes',
              submitLabel: 'Save',
            },
          },
        ],
      },
    ],
  }

  test(
    'APP-PAGES-CRUD-093: an edit form carries no value for a link to many records into a table its reader may not read, and saving it writes nothing to that link',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: quote DV-2026-0142, supplied by two sawmills the admin linked,
      // suppliers being a table only admins may read
      await startServerWithSchema(quoteSuppliersFormApp)
      await createAuthenticatedAdmin({ email: 'admin@atelier-nord.example' })
      await executeQuery([
        "INSERT INTO suppliers (id, name) VALUES (1, 'Scierie du Hainaut'), (2, 'Bois Durand')",
        "INSERT INTO quotes (id, reference) VALUES (1, 'DV-2026-0142')",
      ])
      const linked = await page.request.patch('/api/tables/quotes/records/1', {
        data: { fields: { suppliers: [1, 2] } },
      })
      expect(linked.ok(), await linked.text()).toBe(true)

      // WHEN: Hugo, a member who may edit the quote but not read the
      // suppliers, opens its edit page
      await createAuthenticatedMember({ email: 'hugo@atelier-nord.example' })
      await page.goto('/quotes/1/edit')
      await waitForIslandReady(page)

      // THEN (control): the form is bound to the quote
      await expect(page.getByLabel('Reference')).toHaveValue('DV-2026-0142')

      // AND: the record the form is handed holds no value for the link: not
      // its ids, and not an empty list standing for "nothing linked"
      const islandProps = JSON.parse(
        (await page.locator('[data-island="crud-form"]').getAttribute('data-island-props')) ?? '{}'
      ) as { readonly record?: Readonly<Record<string, unknown>> }
      expect(islandProps.record?.['reference']).toBe('DV-2026-0142')
      expect(islandProps.record).not.toHaveProperty('suppliers')
      expect(JSON.stringify(islandProps)).not.toContain('Scierie du Hainaut')

      // WHEN: he corrects the reference and saves
      await page.getByLabel('Reference').fill('DV-2026-0142-B')
      await page.getByRole('button', { name: 'Save' }).click()
      await expect
        .poll(async () => (await executeQuery('SELECT reference FROM quotes WHERE id = 1')).rows[0])
        .toEqual({ reference: 'DV-2026-0142-B' })

      // THEN: the save wrote nothing to the link it never read: the quote is
      // still supplied by both sawmills
      const kept = await executeQuery('SELECT COUNT(*) AS n FROM quotes_suppliers')
      expect(Number(kept.rows[0]?.n)).toBe(2)
    }
  )

  /**
   * APP-PAGES-CRUD-053 / -054 — the NATIVE save. Before scripts load (or with
   * them off), an edit form posts `application/x-www-form-urlencoded` to
   * `/api/tables/<table>/records/<id>/update`. That path must be the same
   * write the records API performs: record automations fire, and a record a
   * field condition has locked refuses the edit.
   */
  const ordersDeskApp = {
    name: 'orders-desk',
    auth: { strategies: [{ type: 'emailAndPassword' as const }] },
    tables: [
      {
        id: 1,
        name: 'orders',
        fields: [
          { id: 1, name: 'customer', type: 'single-line-text' as const },
          {
            id: 2,
            name: 'status',
            type: 'single-select' as const,
            options: ['open', 'fulfilled'],
          },
          { id: 3, name: 'amount', type: 'decimal' as const },
        ],
        rules: [
          {
            name: 'order-frozen-once-fulfilled',
            kind: 'lock' as const,
            when: { field: 'status', operator: 'eq' as const, value: 'fulfilled' },
            message: 'A fulfilled order can no longer be changed.',
          },
        ],
      },
      {
        id: 2,
        name: 'order_log',
        fields: [{ id: 1, name: 'note', type: 'single-line-text' as const }],
      },
    ],
    automations: [
      {
        name: 'log-order-change',
        trigger: { type: 'record' as const, table: 'orders', events: ['update' as const] },
        actions: [
          {
            name: 'log',
            type: 'record' as const,
            operator: 'create' as const,
            props: {
              table: 'order_log',
              data: { note: 'order {{trigger.data.record.id}} now {{trigger.data.record.amount}}' },
            },
          },
        ],
      },
    ],
  } as const

  test(
    'APP-PAGES-CRUD-053: saving an edit form without scripts fires the record automations an API edit fires',
    { tag: ['@spec', '@domain:pages'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: an open order and an automation that logs every order update
      await startServerWithSchema(ordersDeskApp)
      await createAuthenticatedAdmin()
      await executeQuery(
        "INSERT INTO orders (id, customer, status, amount) VALUES (1, 'Brightwater Café', 'open', 180)"
      )

      // WHEN: the edit form is posted natively, as a browser without scripts sends it
      const saved = await request.post('/api/tables/orders/records/1/update', {
        form: { amount: '250', _redirect: '/orders' },
        maxRedirects: 0,
      })

      // THEN: the browser is sent on, and the amount is stored
      expect(saved.status()).toBe(302)
      expect(saved.headers()['location']).toBe('/orders')
      const { rows } = await executeQuery('SELECT amount FROM orders WHERE id = 1')
      expect(Number(rows[0]?.amount)).toBe(250)

      // AND: the update automation ran, as it does for the same edit through the API
      await expect
        .poll(async () => (await executeQuery('SELECT note FROM order_log')).rows)
        .toEqual([{ note: 'order 1 now 250' }])
    }
  )

  test(
    'APP-PAGES-CRUD-054: saving an edit form without scripts is refused on a record a lock rule of its table has locked, with the rule’s message, and the record keeps its values',
    { tag: ['@spec', '@domain:pages'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: a fulfilled order, which the table's lock rule freezes, and an admin
      // (a rule binds the top role too)
      await startServerWithSchema(ordersDeskApp)
      await createAuthenticatedAdmin()
      await executeQuery(
        "INSERT INTO orders (id, customer, status, amount) VALUES (1, 'Brightwater Café', 'fulfilled', 180)"
      )

      // WHEN: the edit form is posted natively, resending the customer unchanged
      // as a form does, with a new amount
      const refused = await request.post('/api/tables/orders/records/1/update', {
        form: { customer: 'Brightwater Café', amount: '9', _redirect: '/orders' },
        maxRedirects: 0,
      })

      // THEN: the save is refused as the records API refuses it: the rule's
      // message, naming the amount and not the customer it resent unchanged
      expect(refused.status()).toBe(400)
      expect(await refused.json()).toMatchObject({
        success: false,
        code: 'VALIDATION_ERROR',
        message: 'A fulfilled order can no longer be changed.',
        field: 'amount',
        rule: 'order-frozen-once-fulfilled',
        errors: [
          {
            rule: 'order-frozen-once-fulfilled',
            field: 'amount',
            message: 'A fulfilled order can no longer be changed.',
          },
        ],
      })

      // AND: the order keeps its values, and no automation ran
      const { rows } = await executeQuery('SELECT customer, amount FROM orders WHERE id = 1')
      expect(rows.map((row) => ({ ...row, amount: Number(row.amount) }))).toEqual([
        { customer: 'Brightwater Café', amount: 180 },
      ])
      const log = await executeQuery('SELECT COUNT(*) AS n FROM order_log')
      expect(Number(log.rows[0]?.n)).toBe(0)
    }
  )

  /**
   * APP-PAGES-CRUD-112 / -113 — the edit form reads the record's `_locks`.
   * The orders desk again, with an edit page and two rules: a fulfilled
   * order keeps its customer and amount, and an order's status only moves
   * open → packed → fulfilled (or to cancelled on the way). The form draws a
   * field the lock holds as disabled with the rule's message beside it, a
   * refusal the form could not foresee lands its message beside the field it
   * names, and the status choice offers only the moves the record may make.
   */
  const ORDER_FROZEN_MESSAGE = 'A fulfilled order keeps its customer and amount.'
  const ordersEditDeskApp = {
    name: 'orders-edit-desk',
    auth: { strategies: [{ type: 'emailAndPassword' as const }] },
    tables: [
      {
        id: 1,
        name: 'orders',
        fields: [
          { id: 1, name: 'customer', type: 'single-line-text' as const },
          {
            id: 2,
            name: 'status',
            type: 'single-select' as const,
            options: ['open', 'packed', 'fulfilled', 'cancelled'],
          },
          { id: 3, name: 'amount', type: 'decimal' as const },
        ],
        rules: [
          {
            name: 'order-frozen-once-fulfilled',
            kind: 'lock' as const,
            when: { field: 'status', operator: 'eq' as const, value: 'fulfilled' },
            fields: ['customer', 'amount'],
            message: ORDER_FROZEN_MESSAGE,
          },
          {
            name: 'order-status-flow',
            kind: 'transition' as const,
            field: 'status',
            allow: [
              { from: 'open', to: ['packed', 'cancelled'] },
              { from: 'packed', to: ['fulfilled', 'cancelled'] },
            ],
            message: 'An order moves from open to packed, then to fulfilled.',
          },
        ],
      },
    ],
    pages: [
      {
        name: 'edit-order',
        path: '/orders/:id/edit',
        meta: { lang: 'en-US', title: 'Edit order', description: 'Edit one order' },
        components: [
          {
            type: 'form' as const,
            props: { id: 'edit-order-form' },
            action: { type: 'crud' as const, operation: 'update' as const, table: 'orders' },
            dataSource: { table: 'orders', mode: 'single' as const, param: 'id' },
          },
        ],
      },
    ],
  } as const

  const ORDER_ROWS =
    "INSERT INTO orders (id, customer, status, amount) VALUES (1, 'Brightwater Café', 'open', 180), (2, 'Harbour Books', 'fulfilled', 75)"

  test(
    'APP-PAGES-CRUD-112: an edit form draws a field a lock rule keeps from changing as disabled with the rule message, and a refused save shows that message beside the field it names',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: an open order and a fulfilled one, edited by an admin — rules bind admins too
      await startServerWithSchema(ordersEditDeskApp)
      await createAuthenticatedAdmin()
      await executeQuery(ORDER_ROWS)

      // WHEN: the admin opens the fulfilled order's edit page
      await page.goto('/orders/2/edit')
      await waitForIslandReady(page)
      await expect(page.locator('form#edit-order-form [name="customer"]')).toHaveValue(
        'Harbour Books'
      )

      // THEN: the two locked fields are drawn disabled, each with the rule's message beside it
      await expect(page.locator('[name="customer"]')).toBeDisabled()
      await expect(page.locator('[name="amount"]')).toBeDisabled()
      await expect(fieldBox(page, 'customer')).toContainText(ORDER_FROZEN_MESSAGE)
      await expect(fieldBox(page, 'amount')).toContainText(ORDER_FROZEN_MESSAGE)

      // AND: the field the lock leaves free stays a working choice, with no lock message
      await expect(page.getByRole('combobox', { name: 'Status' })).toBeEnabled()
      await expect(fieldBox(page, 'status')).not.toContainText(ORDER_FROZEN_MESSAGE)

      // WHEN: the admin edits the open order, which a colleague fulfils behind her page
      await page.goto('/orders/1/edit')
      await waitForIslandReady(page)
      await expect(page.locator('[name="amount"]')).toBeEnabled()
      await executeQuery("UPDATE orders SET status = 'fulfilled' WHERE id = 1")
      await page.locator('[name="amount"]').fill('250')
      await page.locator('#edit-order-form button[type="submit"]').click()

      // THEN: the refusal reads the rule's message, beside the amount it names
      const amountError = page.locator('[data-slot="field-error"][data-error="amount"]')
      await expect(amountError).toHaveText(ORDER_FROZEN_MESSAGE)
      await expect(page.locator('[name="amount"]')).toHaveAttribute('aria-invalid', 'true')

      // AND: the order keeps its amount
      const { rows } = await executeQuery('SELECT amount FROM orders WHERE id = 1')
      expect(Number(rows[0]?.amount)).toBe(180)
    }
  )

  test(
    'APP-PAGES-CRUD-113: an edit form offers, for a field a transition rule moves, only the values the record may move to',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: an open order, whose status may move only to packed or cancelled
      await startServerWithSchema(ordersEditDeskApp)
      await createAuthenticatedAdmin()
      await executeQuery(ORDER_ROWS)

      // WHEN: the admin opens its edit page and the status choice
      await page.goto('/orders/1/edit')
      await waitForIslandReady(page)
      const status = page.getByRole('combobox', { name: 'Status' })
      await expect(status).toBeEnabled()
      await status.click()
      const listbox = page.getByRole('listbox')

      // THEN: the moves the rule allows are offered, beside the value the order holds
      await expect(listbox.getByRole('option', { name: 'packed', exact: true })).toBeVisible()
      await expect(listbox.getByRole('option', { name: 'cancelled', exact: true })).toBeVisible()
      await expect(listbox.getByRole('option', { name: 'open', exact: true })).toBeVisible()

      // AND: a value the rule would refuse is not offered at all
      await expect(listbox.getByRole('option', { name: 'fulfilled', exact: true })).toHaveCount(0)
    }
  )

  /**
   * APP-PAGES-CRUD-066 — a native save is checked against the row it will
   * write. The form verb drops a field the role may not write and saves the
   * rest, and its row-level gate judges what is left. Example:
   * under an "owner or shared" rule, a member posts
   * `shared: no` with herself as `owner_id`, a column only an admin writes:
   * the owner is dropped, the document judged as it would be written, and the
   * save refused.
   */
  const sharedDocsDeskApp = {
    name: 'team-docs',
    auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
    tables: [
      {
        id: 1,
        name: 'docs',
        fields: [
          { id: 1, name: 'title', type: 'single-line-text' as const },
          { id: 2, name: 'owner_id', type: 'single-line-text' as const },
          { id: 3, name: 'shared', type: 'single-line-text' as const },
        ],
        permissions: {
          read: 'authenticated' as const,
          update: 'authenticated' as const,
          fields: [{ field: 'owner_id', write: ['admin'] }],
        },
        rowLevelPermissions: {
          read: {
            when: {
              logic: 'or' as const,
              conditions: [
                { field: 'owner_id', operator: 'eq' as const, value: '$currentUser.id' },
                { field: 'shared', operator: 'eq' as const, value: 'yes' },
              ],
            },
          },
          write: {
            when: {
              logic: 'or' as const,
              conditions: [
                { field: 'owner_id', operator: 'eq' as const, value: '$currentUser.id' },
                { field: 'shared', operator: 'eq' as const, value: 'yes' },
              ],
            },
          },
        },
      },
    ],
  }

  test(
    'APP-PAGES-CRUD-066: saving an edit form without scripts is checked against the row it will write, so a field the role may not write cannot carry a record out of reach',
    { tag: ['@spec', '@domain:pages'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: two documents Bob owns and shares with the team, and Alice, a
      // member who may edit a shared document but may not change its owner
      await startServerWithSchema(sharedDocsDeskApp)
      const bob = await createAuthenticatedMember({ email: 'bob@team-docs.example' })
      const alice = await createAuthenticatedMember({ email: 'alice@team-docs.example' })
      await executeQuery(
        `INSERT INTO docs (id, title, owner_id, shared) VALUES
          (1, 'Brand guidelines', '${bob.user.id}', 'yes'),
          (2, 'Supplier contracts', '${bob.user.id}', 'yes')`
      )

      // WHEN (control): Alice saves a new title on the first document
      const saved = await request.post('/api/tables/docs/records/1/update', {
        form: { title: 'Brand guidelines 2027', _redirect: '/docs' },
        maxRedirects: 0,
      })

      // THEN: the save goes through and the browser is sent on
      expect(saved.status()).toBe(302)
      const first = await executeQuery('SELECT title FROM docs WHERE id = 1')
      expect(first.rows[0]).toEqual({ title: 'Brand guidelines 2027' })

      // WHEN: she posts the second document unshared, naming herself its owner
      const smuggled = await request.post('/api/tables/docs/records/2/update', {
        form: { shared: 'no', owner_id: alice.user.id, _redirect: '/docs' },
        maxRedirects: 0,
      })

      // THEN: the save is refused as the records API refuses it
      expect(smuggled.status()).toBe(404)

      // AND: the document is exactly as Bob left it
      const second = await executeQuery('SELECT owner_id, shared FROM docs WHERE id = 2')
      expect(second.rows[0]).toEqual({ owner_id: bob.user.id, shared: 'yes' })

      // AND: the same change sent to the records API is refused the same way
      const json = await request.patch('/api/tables/docs/records/2', {
        data: { fields: { shared: 'no', owner_id: alice.user.id } },
      })
      expect(json.status()).toBe(404)
    }
  )

  /**
   * APP-PAGES-CRUD-067 — an edit form never names a many-to-one link its
   * reader may not read. The link is the record's own value, so the form
   * keeps it and a save that leaves it untouched keeps it too; the related
   * row's name is not the reader's to see, here as on the records API
   * (API-TABLES-RECORDS-GET-014).
   */
  const primaryLabelDeskApp = {
    ...labelledProjectDeskApp,
    tables: [
      labelledProjectDeskApp.tables[0]!,
      {
        id: 1,
        name: 'projects',
        fields: [
          { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
          {
            id: 2,
            name: 'label',
            type: 'relationship' as const,
            relatedTable: 'labels',
            relationType: 'many-to-one' as const,
            displayField: 'name',
          },
        ],
        permissions: { read: 'authenticated' as const, update: 'authenticated' as const },
      },
    ],
    pages: [
      {
        name: 'project-edit',
        path: '/projects/:id/edit',
        meta: { lang: 'en-US', title: 'Edit project', description: 'Edit a project' },
        components: [
          {
            type: 'form' as const,
            dataSource: { table: 'projects', mode: 'single' as const, param: 'id' },
            fields: [
              { field: 'title', label: 'Title' },
              { field: 'label', label: 'Label' },
            ],
            action: {
              type: 'crud' as const,
              operation: 'update' as const,
              table: 'projects',
              submitLabel: 'Save',
            },
          },
        ],
      },
    ],
  }

  test(
    'APP-PAGES-CRUD-067: an edit form never names a many-to-one link its reader may not read, and saving it untouched keeps the link',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a project filed under a shared label and one filed under a
      // private label another member owns
      await startServerWithSchema(primaryLabelDeskApp)
      await createAuthenticatedAdmin({ email: 'admin@studio.example' })
      await executeQuery([
        "INSERT INTO labels (id, name, owner_id, visibility) VALUES (1, 'Roadmap', 'nobody', 'team'), (3, 'Acquisition talks', 'theo', 'private')",
        "INSERT INTO projects (id, title, label) VALUES (1, 'Studio rebrand', 3), (2, 'Website refresh', 1)",
      ])
      await createAuthenticatedMember({ email: 'maya@studio.example' })

      // WHEN (control): Maya opens the project filed under the shared label
      await page.goto('/projects/2/edit')
      await waitForIslandReady(page)

      // THEN: its label is shown by name
      await expect(page.getByRole('combobox', { name: 'Label' })).toHaveValue('Roadmap')

      // WHEN: she opens the project filed under the private label
      await page.goto('/projects/1/edit')
      await waitForIslandReady(page)

      // THEN: the private label's name appears nowhere on the page
      await expect(page.getByLabel('Title')).toHaveValue('Studio rebrand')
      expect(await page.content()).not.toContain('Acquisition talks')

      // WHEN: she saves a new title and leaves the label alone
      await page.getByLabel('Title').fill('Studio rebrand, phase two')
      await page.getByRole('button', { name: 'Save' }).click()

      // THEN: the title is saved and the project is still filed under the private label
      await expect
        .poll(
          async () => (await executeQuery('SELECT title, label FROM projects WHERE id = 1')).rows[0]
        )
        .toEqual({ title: 'Studio rebrand, phase two', label: 3 })
    }
  )

  /**
   * APP-PAGES-CRUD-069 — a native save that links a row its author may not
   * read answers as a link to a row that does not exist. The form verb runs
   * the same write as the JSON verb, which judges the link target by the
   * writer's read rules before anything is written: a private label another
   * member owns and a label that does not exist answer the same
   * `400 VALIDATION_ERROR`, and no project is filed under either.
   */
  test(
    'APP-PAGES-CRUD-069: saving an edit form without scripts that links a row its author may not read answers as a link to a missing row and keeps the stored link',
    { tag: ['@spec', '@domain:pages'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: a project filed under a team label, a second team label, a
      // private label Theo owns, and Maya, a member who may read team labels only
      await startServerWithSchema(primaryLabelDeskApp)
      await executeQuery([
        "INSERT INTO labels (id, name, owner_id, visibility) VALUES (1, 'Roadmap', 'nobody', 'team'), (2, 'Hiring', 'nobody', 'team'), (3, 'Acquisition talks', 'theo', 'private')",
        "INSERT INTO projects (id, title, label) VALUES (1, 'Studio rebrand', 1)",
      ])
      await createAuthenticatedMember({ email: 'maya@studio.example' })

      // WHEN (control): Maya saves the project under the other team label
      const readable = await request.post('/api/tables/projects/records/1/update', {
        form: { label: '2', _redirect: '/projects' },
        maxRedirects: 0,
      })

      // THEN: the save goes through and the browser is sent on
      expect(readable.status()).toBe(302)

      // WHEN: she saves it under a label that does not exist
      const missing = await request.post('/api/tables/projects/records/1/update', {
        form: { label: '99', _redirect: '/projects' },
        maxRedirects: 0,
      })

      // THEN: the save is refused as a reference to nothing
      expect(missing.status()).toBe(400)

      // WHEN: she saves it under Theo's private label
      const hidden = await request.post('/api/tables/projects/records/1/update', {
        form: { label: '3', _redirect: '/projects' },
        maxRedirects: 0,
      })

      // THEN: the answer is exactly the missing label's, status and body
      expect(hidden.status()).toBe(missing.status())
      expect(await hidden.text()).toBe(await missing.text())

      // AND: the project is still filed under the team label she chose
      const stored = await executeQuery('SELECT label FROM projects WHERE id = 1')
      expect(stored.rows[0]).toEqual({ label: 2 })
    }
  )

  /**
   * APP-PAGES-CRUD-072 — an update form draws its controls from the same
   * per-reader field list a create form does (APP-PAGES-FORM-080): a control
   * only for a field its reader may write, and no name, label or option of a
   * field she may not read. The single-record pruning (-043) keeps a hidden
   * VALUE out of the island props; the controls the server draws before the
   * scripts run are pruned the same way. The admin control draws them all.
   */
  const supportDeskEditApp = {
    name: 'support-desk',
    auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
    tables: [
      {
        id: 1,
        name: 'tickets',
        fields: [
          { id: 1, name: 'subject', type: 'single-line-text' as const },
          {
            id: 2,
            name: 'status',
            type: 'single-select' as const,
            options: ['Open', 'Waiting on customer', 'Resolved'],
          },
          {
            id: 3,
            name: 'escalation_tier',
            type: 'single-select' as const,
            options: ['Code Crimson', 'Code Amber'],
          },
        ],
        permissions: {
          read: 'authenticated' as const,
          update: 'authenticated' as const,
          fields: [
            { field: 'status', write: ['admin'] },
            { field: 'escalation_tier', read: ['admin'], write: ['admin'] },
          ],
        },
      },
    ],
    pages: [
      {
        name: 'ticket-edit',
        path: '/tickets/:id/edit',
        meta: { lang: 'en-US', title: 'Edit ticket', description: 'Edit a support ticket' },
        components: [
          {
            type: 'form' as const,
            props: { id: 'ticket-edit-form' },
            dataSource: { table: 'tickets', mode: 'single' as const, param: 'id' },
            fields: [
              { field: 'subject', label: 'Subject' },
              { field: 'status', label: 'Status' },
              { field: 'escalation_tier', label: 'Escalation tier' },
            ],
            action: {
              type: 'crud' as const,
              operation: 'update' as const,
              table: 'tickets',
              submitLabel: 'Save',
            },
          },
        ],
      },
    ],
  }

  const SUPPORT_TICKET =
    "INSERT INTO tickets (id, subject, status, escalation_tier) VALUES (1, 'Invoice PDF renders blank', 'Open', 'Code Crimson')"

  test(
    'APP-PAGES-CRUD-072: an update form offers a control only for a field its reader may write and names no field she may not read',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
    }) => {
      // GIVEN: a ticket whose status only an admin changes and whose
      // escalation tier only an admin reads, and Omar, a member, signed in
      await startServerWithSchema(supportDeskEditApp)
      await executeQuery(SUPPORT_TICKET)
      await createAuthenticatedMember({ email: 'omar@support-desk.example' })

      // AND (control): the records API answers him the status but not the tier
      const api = await page.request.get('/api/tables/tickets/records/1')
      expect(api.status()).toBe(200)
      const wire = JSON.stringify(await api.json())
      expect(wire).toContain('"status":"Open"')
      expect(wire).not.toContain('escalation_tier')

      // WHEN: he opens the ticket's edit page, before and after its scripts run
      const html = await (await page.request.get('/tickets/1/edit')).text()
      await page.goto('/tickets/1/edit')
      await waitForIslandReady(page)
      const form = page.locator('#ticket-edit-form')

      // THEN (control): he may edit the subject, on the server-drawn page and the live one
      expect(html).toMatch(serverDrawnControl('subject'))
      await expect(form.locator('[name="subject"]')).toHaveValue('Invoice PDF renders blank')

      // AND: the page names the escalation tier nowhere — its column, its label, its options
      for (const leak of ['escalation_tier', 'Escalation tier', 'Code Crimson', 'Code Amber']) {
        expect(html, `the server-drawn page names « ${leak} »`).not.toContain(leak)
      }
      expect(await page.content()).not.toContain('Code Crimson')

      // AND: no control is offered for the status he may read but not write
      expect(html).not.toMatch(serverDrawnControl('status'))
      await expect(form.locator('[name="status"]')).toHaveCount(0)

      // WHEN (control): Inès, an admin, opens the same page
      await createAuthenticatedAdmin({ email: 'ines@support-desk.example' })
      const adminHtml = await (await page.request.get('/tickets/1/edit')).text()

      // THEN: she is offered a control for both fields
      expect(adminHtml).toMatch(serverDrawnControl('status'))
      expect(adminHtml).toMatch(serverDrawnControl('escalation_tier'))
      expect(adminHtml).toContain('Code Crimson')
    }
  )
})

/** A control the server drew for `field`: an input, a select or a textarea carrying its name (APP-PAGES-CRUD-072). */
const serverDrawnControl = (field: string): RegExp =>
  new RegExp(`<(?:input|select|textarea)\\b[^>]*\\bname="${field}"`)

/**
 * An edit form bound to one record by a `filter` edits THAT record
 * (`APP-PAGES-CRUD-073`). A project page's budget form is bound to "the budget of this project"
 * (`project eq $param.id`): it must never fall back to the first budget of the table.
 *
 * Two projects, their budgets inserted in the opposite order, so the first
 * budget of the table belongs to the SECOND project.
 */
const projectBudgetFormApp = {
  name: 'project-budgets',
  tables: [
    {
      id: 1,
      name: 'projects',
      fields: [{ id: 1, name: 'title', type: 'single-line-text' as const }],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
    {
      id: 2,
      name: 'budgets',
      fields: [
        {
          id: 1,
          name: 'project',
          type: 'relationship' as const,
          relatedTable: 'projects',
          relationType: 'many-to-one' as const,
        },
        { id: 2, name: 'amount', type: 'decimal' as const },
      ],
      permissions: { read: 'all' as const, create: 'all' as const, update: 'all' as const },
    },
  ],
  pages: [
    {
      name: 'project',
      path: '/projects/:id',
      meta: { lang: 'en-US', title: 'Project', description: 'A project and its budget' },
      dataSource: { table: 'projects', mode: 'single' as const, param: 'id' },
      components: [
        { type: 'text' as const, element: 'h1' as const, content: '$record.title' },
        {
          type: 'form' as const,
          props: { id: 'budget-form' },
          dataSource: {
            table: 'budgets',
            mode: 'single' as const,
            filter: [{ field: 'project', operator: 'eq' as const, value: '$param.id' }],
          },
          action: { type: 'crud' as const, operation: 'update' as const, table: 'budgets' },
          fields: [{ field: 'amount', label: 'Amount' }],
        },
      ],
    },
  ],
}

const PROJECT_BUDGET_ROWS = [
  "INSERT INTO projects (id, title) VALUES (1, 'Harbour wall repair'), (2, 'Lighthouse repaint')",
  'INSERT INTO budgets (id, project, amount) VALUES (1, 2, 222)',
  'INSERT INTO budgets (id, project, amount) VALUES (2, 1, 111)',
]

/** Each project's budget as stored, keyed by project id. */
const budgetsByProject = async (
  executeQuery: ExecuteQueryFn
): Promise<Readonly<Record<string, number>>> => {
  const { rows } = await executeQuery('SELECT project, amount FROM budgets ORDER BY id')
  return Object.fromEntries(rows.map((row) => [String(row['project']), Number(row['amount'])]))
}

test.describe('US-PAGES-CRUD-COMPONENTS-002: an edit form bound by a filter edits the record its filter matches', () => {
  test(
    "APP-PAGES-CRUD-073: an edit form bound to one record by a filter opens with that record and saves over it, never over another project's budget",
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: two projects, each page carrying a form bound to the budget
      // whose project is the page's own; the first budget of the table belongs
      // to the second project
      await startServerWithSchema(projectBudgetFormApp)
      await executeQuery(PROJECT_BUDGET_ROWS)

      // WHEN: a visitor opens the second project's page
      await page.goto('/projects/2')
      await waitForIslandReady(page)

      // THEN: its form opens with the second project's budget
      await expect(page.locator('#budget-form [name="amount"]')).toHaveValue(/^222(\.0+)?$/)

      // WHEN: she opens the first project's page
      await page.goto('/projects/1')
      await waitForIslandReady(page)

      // THEN: its form opens with the first project's budget
      await expect(page.locator('#budget-form [name="amount"]')).toHaveValue(/^111(\.0+)?$/)

      // WHEN: she sets the first project's budget to 150 and saves
      await page.locator('#budget-form [name="amount"]').fill('150')
      await page.locator('#budget-form button[type="submit"]').click()
      await page.waitForLoadState('load')

      // THEN: the first project's budget is 150, and the second project's is
      // still 222
      await expect.poll(() => budgetsByProject(executeQuery)).toEqual({ '1': 150, '2': 222 })
    }
  )
})
