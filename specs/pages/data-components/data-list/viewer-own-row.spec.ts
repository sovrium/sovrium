/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { TEST_INTERNAL_SCHEDULER_TOKEN } from '@/specs/fixtures/test-constants'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { APIRequestContext, Locator, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for the reader's own related row on a list item: `dataSource.mine`
 * and the `crud` action's `operation: toggle`.
 *
 * Source story: docs/user-stories/as-developer/pages/data-components/data-list/viewer-own-row.md
 *   → US-PAGES-DATA-COMPONENTS-DATA-LIST-VIEWER-OWN-ROW
 *
 * A course page lists its lessons. Each reader has completed some of them, and
 * each completion is a row of `completions` naming the lesson (`lesson`) and
 * the reader (`member`). A lookup or rollup field would give every reader the
 * same answer; `mine: { table: completions, link: lesson, user: member, as:
 * done }` gives each item the READER's own row as `$record.done`, empty when she
 * has none, so the existing row visibility rules switch the item's controls on
 * it, and `crud` `operation: toggle` with `mine: done` creates or deletes it.
 *
 * Every criterion is measured for TWO readers whose completions differ, so a
 * join that ignored the person — or read the first completion of the lesson,
 * whoever wrote it — fails at least one half.
 */

const ADA = { email: 'ada@course.example', password: 'AdaLearns123!', name: 'Ada Lovelace' }
const GRACE = { email: 'grace@course.example', password: 'GraceLearns123!', name: 'Grace Hopper' }
const LEO = { email: 'leo@course.example', password: 'LeoWatches123!', name: 'Léo Martin' }

/**
 * The reading list of APP-LIST-VIEWER-OWN-ROW-006: each reader's own bookmark
 * of a book joined as `mark`, its note and its shelf read one level down.
 * `firstId` places its tables after an app's own, so the regression can fold it
 * into the course boot.
 */
const readingListTables = (firstId: number) => [
  {
    id: firstId,
    name: 'books',
    fields: [{ id: 1, name: 'title', type: 'single-line-text' as const }],
    permissions: { read: 'authenticated' as const },
  },
  {
    id: firstId + 1,
    name: 'shelves',
    fields: [{ id: 1, name: 'name', type: 'single-line-text' as const }],
    permissions: { read: 'authenticated' as const },
  },
  {
    id: firstId + 2,
    name: 'bookmarks',
    fields: [
      {
        id: 1,
        name: 'book',
        type: 'relationship' as const,
        relatedTable: 'books',
        relationType: 'many-to-one' as const,
        displayField: 'title',
      },
      { id: 2, name: 'reader', type: 'user' as const },
      { id: 3, name: 'note', type: 'single-line-text' as const },
      {
        id: 4,
        name: 'shelf',
        type: 'relationship' as const,
        relatedTable: 'shelves',
        relationType: 'many-to-one' as const,
        displayField: 'name',
      },
    ],
    permissions: {
      read: 'authenticated' as const,
      create: ['admin', 'member'] as readonly string[],
    },
  },
]

const readingPage = {
  name: 'reading',
  path: '/reading',
  access: 'authenticated' as const,
  meta: { lang: 'en-US', title: 'Reading list', description: 'The books to read' },
  components: [
    {
      type: 'list' as const,
      props: { id: 'books' },
      dataSource: {
        table: 'books',
        sort: [{ field: 'id', direction: 'asc' as const }],
        mine: { table: 'bookmarks', link: 'book', user: 'reader', as: 'mark' },
      },
      children: [
        { type: 'text' as const, element: 'h3' as const, content: '$record.title' },
        {
          type: 'text' as const,
          element: 'p' as const,
          props: { 'data-testid': 'note' },
          content: 'Note: $record.mark.note',
        },
        {
          type: 'text' as const,
          element: 'p' as const,
          props: { 'data-testid': 'shelf' },
          content: 'On $record.mark.shelf',
          visibility: { record: { field: 'mark', isNotEmpty: true as const } },
        },
      ],
    },
  ],
}

/**
 * The book page of APP-LIST-VIEWER-OWN-ROW-007: a collection page per book, on
 * which a list of that one book joins the reader's own bookmark of it — the
 * collection's own `$record` is the book, the list's item reads her bookmark.
 */
const bookPage = {
  name: 'book',
  path: '/books/:id',
  access: 'authenticated' as const,
  collection: { table: 'books', slugField: 'id' },
  meta: { lang: 'en-US', title: 'Book', description: 'One book of the reading list' },
  components: [
    { type: 'text' as const, element: 'h1' as const, content: '$record.title' },
    {
      type: 'list' as const,
      props: { id: 'my-bookmark' },
      dataSource: {
        table: 'books',
        filter: [{ field: 'id', operator: 'eq' as const, value: '$record.id' }],
        mine: { table: 'bookmarks', link: 'book', user: 'reader', as: 'mark' },
      },
      children: [
        {
          type: 'text' as const,
          element: 'p' as const,
          props: { 'data-testid': 'book-note' },
          content: 'Your note: $record.mark.note',
        },
        {
          type: 'text' as const,
          element: 'p' as const,
          props: { 'data-testid': 'book-shelf' },
          content: 'Filed on $record.mark.shelf',
          visibility: { record: { field: 'mark', isNotEmpty: true as const } },
        },
      ],
    },
  ],
}

/** The course page: its lessons, each with the reader's completion and its toggle. */
const coursePage = {
  name: 'course',
  path: '/course',
  access: 'authenticated' as const,
  meta: { lang: 'en-US', title: 'Course', description: 'The lessons of the course' },
  components: [
    {
      type: 'list' as const,
      props: { id: 'lessons' },
      dataSource: {
        table: 'lessons',
        sort: [{ field: 'position', direction: 'asc' as const }],
        mine: { table: 'completions', link: 'lesson', user: 'member', as: 'done' },
      },
      children: [
        { type: 'text' as const, element: 'p' as const, content: '$record.title' },
        {
          type: 'text' as const,
          element: 'span' as const,
          content: 'Completed',
          visibility: { record: { field: 'done', isNotEmpty: true as const } },
          props: { 'data-testid': 'done-mark' },
        },
        {
          type: 'button' as const,
          content: 'Mark complete',
          visibility: { record: { field: 'done', isEmpty: true as const } },
          action: {
            type: 'crud' as const,
            operation: 'toggle' as const,
            table: 'completions',
            mine: 'done',
            onError: {
              toast: {
                message: 'You may not mark lessons complete.',
                variant: 'error' as const,
              },
            },
          },
        },
        {
          type: 'button' as const,
          content: 'Mark not complete',
          visibility: { record: { field: 'done', isNotEmpty: true as const } },
          action: {
            type: 'crud' as const,
            operation: 'toggle' as const,
            table: 'completions',
            mine: 'done',
          },
        },
      ],
    },
  ],
}

/**
 * Members may tick and untick a completion; a viewer may read the course and
 * its completions but write none.
 */
const courseApp = {
  name: 'course-room',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'lessons',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'position', type: 'integer' as const },
      ],
      permissions: { read: 'authenticated' as const },
    },
    {
      id: 2,
      name: 'completions',
      fields: [
        {
          id: 1,
          name: 'lesson',
          type: 'relationship' as const,
          relatedTable: 'lessons',
          relationType: 'many-to-one' as const,
          displayField: 'title',
        },
        { id: 2, name: 'member', type: 'user' as const },
      ],
      permissions: {
        read: 'authenticated' as const,
        create: ['admin', 'member'] as readonly string[],
        delete: ['admin', 'member'] as readonly string[],
      },
    },
  ],
  pages: [coursePage],
}

/**
 * An ideas board (APP-LIST-VIEWER-OWN-ROW-011): the ideas sorted by their vote
 * count, most voted first, each with a toggle casting or taking back the
 * reader's own vote. A press moves the idea's row, so what the keyboard focus
 * follows after the redraw decides which idea a second press votes for.
 */
const ideaBoardApp = {
  name: 'idea-board',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'ideas',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        {
          id: 2,
          name: 'votes',
          type: 'relationship' as const,
          relatedTable: 'votes',
          relationType: 'one-to-many' as const,
          foreignKey: 'idea',
        },
        { id: 3, name: 'vote_count', type: 'count' as const, relationshipField: 'votes' },
      ],
      permissions: { read: 'authenticated' as const, create: 'authenticated' as const },
    },
    {
      id: 2,
      name: 'votes',
      fields: [
        {
          id: 1,
          name: 'idea',
          type: 'relationship' as const,
          relatedTable: 'ideas',
          relationType: 'many-to-one' as const,
          required: true,
        },
        { id: 2, name: 'voter', type: 'user' as const, required: true, default: '$currentUser' },
      ],
      permissions: {
        read: 'authenticated' as const,
        create: 'authenticated' as const,
        delete: 'authenticated' as const,
      },
    },
  ],
  pages: [
    {
      name: 'ideas',
      path: '/ideas',
      access: 'authenticated' as const,
      components: [
        { type: 'text' as const, element: 'h1' as const, content: 'Ideas for the workshop' },
        {
          type: 'list' as const,
          props: { id: 'ideas', 'aria-label': 'Ideas' },
          dataSource: {
            table: 'ideas',
            sort: [
              { field: 'vote_count', direction: 'desc' as const },
              { field: 'title', direction: 'asc' as const },
            ],
            mine: { table: 'votes', link: 'idea', user: 'voter', as: 'my_vote' },
          },
          children: [
            {
              type: 'text' as const,
              element: 'p' as const,
              content: '$record.title ($record.vote_count)',
            },
            {
              type: 'button' as const,
              props: { 'aria-label': 'Vote for $record.title' },
              content: 'Vote',
              action: {
                type: 'crud' as const,
                operation: 'toggle' as const,
                table: 'votes',
                mine: 'my_vote',
              },
            },
          ],
        },
      ],
    },
  ],
}

/** The ideas in the order the board shows them, each as its paragraph reads. */
const ideasInOrder = (page: Page): Promise<readonly string[]> =>
  page.locator('#ideas li p').allTextContents()

/** The accessible name of the element holding the keyboard focus. */
const focusedVote = (page: Page): Promise<string | null> =>
  page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? null)

/** A catalogue of courses, each card offering to enrol or to leave (APP-LIST-VIEWER-OWN-ROW-005). */
const catalogueApp = {
  name: 'course-catalogue',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'courses',
      fields: [{ id: 1, name: 'title', type: 'single-line-text' as const }],
      permissions: { read: 'authenticated' as const },
    },
    {
      id: 2,
      name: 'enrolments',
      fields: [
        {
          id: 1,
          name: 'course',
          type: 'relationship' as const,
          relatedTable: 'courses',
          relationType: 'many-to-one' as const,
          displayField: 'title',
        },
        { id: 2, name: 'member', type: 'user' as const },
      ],
      permissions: {
        read: 'authenticated' as const,
        create: ['admin', 'member'] as readonly string[],
        delete: ['admin', 'member'] as readonly string[],
      },
    },
  ],
  pages: [
    {
      name: 'catalogue',
      path: '/catalogue',
      access: 'authenticated' as const,
      meta: { lang: 'en-US', title: 'Courses', description: 'Every course' },
      components: [
        {
          type: 'gallery' as const,
          props: { id: 'courses' },
          dataSource: {
            table: 'courses',
            mine: { table: 'enrolments', link: 'course', user: 'member', as: 'enrolment' },
          },
          galleryCard: {
            // A card that is itself a link: its buttons must keep their press
            onClick: { type: 'navigate' as const, path: '/courses/$record.id' },
            children: [
              { type: 'text' as const, element: 'h3' as const, content: '$record.title' },
              {
                type: 'button' as const,
                content: 'Enrol',
                visibility: { record: { field: 'enrolment', isEmpty: true as const } },
                action: {
                  type: 'crud' as const,
                  operation: 'toggle' as const,
                  table: 'enrolments',
                  mine: 'enrolment',
                },
              },
              {
                type: 'button' as const,
                content: 'Leave',
                visibility: { record: { field: 'enrolment', isNotEmpty: true as const } },
                action: {
                  type: 'crud' as const,
                  operation: 'toggle' as const,
                  table: 'enrolments',
                  mine: 'enrolment',
                },
              },
            ],
          },
        },
      ],
    },
  ],
}

/**
 * The course in two languages, each lesson carrying ONE toggle button rather
 * than a pair switched by visibility (APP-LIST-VIEWER-OWN-ROW-008): the button
 * itself must say whether the reader's row exists, in the page's language.
 */
const bilingualToggleApp = {
  ...courseApp,
  name: 'course-room-bilingual',
  languages: {
    default: 'en',
    supported: [
      { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' as const },
      { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' as const },
    ],
    translations: {
      en: { 'lesson.done': 'Done', 'lesson.toggle': 'Mark this lesson done, or undo it' },
      fr: {
        'lesson.done': 'Terminé',
        'lesson.toggle': 'Marquer cette leçon comme terminée, ou annuler',
      },
    },
  },
  pages: [
    {
      ...coursePage,
      meta: { title: 'Course', description: 'The lessons of the course' },
      components: [
        {
          type: 'list' as const,
          props: { id: 'lessons' },
          dataSource: coursePage.components[0]!.dataSource,
          children: [
            { type: 'text' as const, element: 'p' as const, content: '$record.title' },
            {
              type: 'button' as const,
              content: '$t:lesson.done',
              props: { 'aria-label': '$t:lesson.toggle' },
              action: {
                type: 'crud' as const,
                operation: 'toggle' as const,
                table: 'completions',
                mine: 'done',
              },
            },
          ],
        },
      ],
    },
  ],
}

/**
 * The course with ONE toggle per lesson whose success says something different
 * for each direction (APP-LIST-VIEWER-OWN-ROW-010): `created` once the press
 * made her completion, `deleted` once it took it away. The second page keeps
 * a plain `onSuccess`, which still applies to both directions.
 */
const splitToastApp = {
  ...courseApp,
  name: 'course-room-split-toast',
  pages: [
    {
      ...coursePage,
      components: [
        {
          type: 'list' as const,
          props: { id: 'lessons' },
          dataSource: coursePage.components[0]!.dataSource,
          children: [
            { type: 'text' as const, element: 'p' as const, content: '$record.title' },
            {
              type: 'button' as const,
              content: 'Done',
              action: {
                type: 'crud' as const,
                operation: 'toggle' as const,
                table: 'completions',
                mine: 'done',
                onSuccess: {
                  created: {
                    toast: { variant: 'success' as const, message: 'Lesson marked complete' },
                  },
                  deleted: {
                    toast: { variant: 'info' as const, message: 'Lesson back on your list' },
                  },
                },
              },
            },
          ],
        },
      ],
    },
    {
      ...coursePage,
      name: 'course-plain',
      path: '/course-plain',
      components: [
        {
          type: 'list' as const,
          props: { id: 'lessons' },
          dataSource: coursePage.components[0]!.dataSource,
          children: [
            { type: 'text' as const, element: 'p' as const, content: '$record.title' },
            {
              type: 'button' as const,
              content: 'Done',
              action: {
                type: 'crud' as const,
                operation: 'toggle' as const,
                table: 'completions',
                mine: 'done',
                onSuccess: { toast: { variant: 'success' as const, message: 'Progress saved' } },
              },
            },
          ],
        },
      ],
    },
  ],
}

const TOGGLE_NAME = {
  en: 'Mark this lesson done, or undo it',
  fr: 'Marquer cette leçon comme terminée, ou annuler',
} as const

const CATALOGUE_ROWS = [
  "INSERT INTO courses (id, title) VALUES (1, 'Data modelling'), (2, 'Writing for the web')",
]

const LESSON_ROWS = [
  `INSERT INTO lessons (id, title, position) VALUES
     (1, 'Install the tools', 1),
     (2, 'Your first page', 2),
     (3, 'Bind a table', 3),
     (4, 'Ship it', 4)`,
]

/**
 * A to-do list on a page (APP-LIST-VIEWER-OWN-ROW-009): the steps of an
 * onboarding checklist are rows of `onboarding_steps`; each reader's ticks are
 * rows of `step_ticks`, naming the step, the reader (`member`, the `mine`
 * person) and, through a `created-by` field, the account that wrote the tick.
 * A ticked step is drawn struck through; its toggle ticks and unticks it.
 */
const checklistApp = {
  name: 'team-onboarding',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'onboarding_steps',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'position', type: 'integer' as const },
      ],
      permissions: { read: 'authenticated' as const },
    },
    {
      id: 2,
      name: 'step_ticks',
      fields: [
        {
          id: 1,
          name: 'step',
          type: 'relationship' as const,
          relatedTable: 'onboarding_steps',
          relationType: 'many-to-one' as const,
          displayField: 'title',
        },
        { id: 2, name: 'member', type: 'user' as const },
        { id: 3, name: 'ticked_by', type: 'created-by' as const },
      ],
      permissions: {
        read: 'authenticated' as const,
        create: ['admin', 'member'] as readonly string[],
        delete: ['admin', 'member'] as readonly string[],
      },
    },
  ],
  pages: [
    {
      name: 'onboarding',
      path: '/onboarding',
      access: 'authenticated' as const,
      meta: { lang: 'en-US', title: 'Onboarding', description: 'Your first week' },
      components: [
        {
          type: 'list' as const,
          props: { id: 'checklist' },
          dataSource: {
            table: 'onboarding_steps',
            sort: [{ field: 'position', direction: 'asc' as const }],
            mine: { table: 'step_ticks', link: 'step', user: 'member', as: 'ticked' },
          },
          children: [
            {
              type: 'text' as const,
              element: 'p' as const,
              content: '$record.title',
              props: { className: 'line-through text-muted-foreground', 'data-testid': 'done' },
              visibility: { record: { field: 'ticked', isNotEmpty: true as const } },
            },
            {
              type: 'text' as const,
              element: 'p' as const,
              content: '$record.title',
              props: { 'data-testid': 'to-do' },
              visibility: { record: { field: 'ticked', isEmpty: true as const } },
            },
            {
              type: 'button' as const,
              content: 'Done',
              props: { 'aria-label': 'Tick or untick this step' },
              action: {
                type: 'crud' as const,
                operation: 'toggle' as const,
                table: 'step_ticks',
                mine: 'ticked',
              },
            },
          ],
        },
      ],
    },
  ],
}

const STEP_ROWS = [
  `INSERT INTO onboarding_steps (id, title, position) VALUES
     (1, 'Read the handbook', 1),
     (2, 'Set up your laptop', 2),
     (3, 'Meet your buddy', 3)`,
]

/** The checklist item of the step titled `title`. */
const stepItem = (page: Page, title: string) =>
  page.locator('#checklist li', { has: page.getByText(title, { exact: true }) })

/** The ticks stored for `memberId`, read straight from the database (soft deletes included). */
const ticksOf = async (executeQuery: ExecuteQueryFn, memberId: string): Promise<number> =>
  Number(
    (await executeQuery('SELECT count(*) AS n FROM step_ticks WHERE member = $1', [memberId]))
      .rows[0]?.['n']
  )

/**
 * Ada ticks and unticks steps of the checklist, each tick drawn struck through
 * and stamped with her as its author; Grace's tick of the same step is beside
 * hers. Then Ada's account is erased (scheduled, grace window collapsed, the
 * sweep run): every tick she wrote is gone from the table, and Grace's stays.
 * Expects a booted `checklistApp` whose steps are seeded, and no signed-in user.
 */
async function expectChecklistTicksStruckAndErased(
  page: Page,
  executeQuery: ExecuteQueryFn,
  createAuthenticatedMember: (data: typeof ADA) => Promise<{ user: { id: string } }>,
  signIn: (data: typeof ADA) => Promise<unknown>
): Promise<void> {
  // GIVEN: Grace ticked "Read the handbook" through the records API
  const grace = await createAuthenticatedMember(GRACE)
  const graceTick = await page.request.post('/api/tables/step_ticks/records', {
    data: { fields: { step: 1, member: grace.user.id } },
  })
  expect(graceTick.status(), await graceTick.text()).toBe(201)

  // WHEN: Ada opens the checklist and ticks the first two steps
  const ada = await createAuthenticatedMember(ADA)
  await signIn(ADA)
  await page.goto('/onboarding')
  await expect(stepItem(page, 'Read the handbook').getByTestId('to-do')).toBeVisible()
  for (const title of ['Read the handbook', 'Set up your laptop']) {
    await stepItem(page, title).getByRole('button').click()
    await expect(stepItem(page, title).getByRole('button')).toHaveAttribute('aria-pressed', 'true')
  }

  // THEN: each ticked step is drawn struck through, the untouched one is not
  for (const title of ['Read the handbook', 'Set up your laptop']) {
    const done = stepItem(page, title).getByTestId('done')
    await expect(done).toBeVisible()
    await expect(done).toHaveCSS('text-decoration-line', 'line-through')
    await expect(stepItem(page, title).getByTestId('to-do')).toHaveCount(0)
  }
  const pending = stepItem(page, 'Meet your buddy').getByTestId('to-do')
  await expect(pending).toBeVisible()
  await expect(pending).not.toHaveCSS('text-decoration-line', 'line-through')

  // WHEN: she unticks "Set up your laptop"
  await stepItem(page, 'Set up your laptop').getByRole('button').click()

  // THEN: it is drawn plain again
  await expect(stepItem(page, 'Set up your laptop').getByTestId('to-do')).toBeVisible()
  await expect(stepItem(page, 'Set up your laptop').getByTestId('done')).toHaveCount(0)

  // WHEN: she ticks "Meet your buddy"
  await stepItem(page, 'Meet your buddy').getByRole('button').click()
  await expect(stepItem(page, 'Meet your buddy').getByTestId('done')).toBeVisible()

  // THEN: two live ticks are hers, each stamped with her as the account that
  // wrote it (the untick soft-deleted the third, which stays in the table)
  const authored = await executeQuery(
    'SELECT ticked_by FROM step_ticks WHERE member = $1 AND deleted_at IS NULL ORDER BY step',
    [ada.user.id]
  )
  expect(authored.rows.map((row: { ticked_by: unknown }) => String(row.ticked_by))).toEqual([
    ada.user.id,
    ada.user.id,
  ])

  // WHEN: Ada's account is erased
  const scheduled = await page.request.post('/api/account/delete', { data: { confirm: true } })
  expect(scheduled.status(), await scheduled.text()).toBe(202)
  await executeQuery(
    `UPDATE auth.user SET "scheduledErasureAt" = now() - INTERVAL '1 day' WHERE id = $1`,
    [ada.user.id]
  )
  const purge = await page.request.post('/api/account/purge-due', {
    headers: { 'X-Internal-Scheduler-Token': TEST_INTERNAL_SCHEDULER_TOKEN },
  })
  expect(purge.status(), await purge.text()).toBe(200)

  // THEN: every tick she wrote, the soft-deleted one included, is deleted
  // from the table, not left there without a person
  await expect.poll(() => ticksOf(executeQuery, ada.user.id)).toBe(0)
  const left = await executeQuery('SELECT step, member, ticked_by FROM step_ticks')
  expect(left.rows).toHaveLength(1)
  expect(left.rows.filter((row: { member: unknown }) => row.member === null)).toEqual([])

  // AND (control): Grace's tick of the same step is still there, and still hers
  expect(await ticksOf(executeQuery, grace.user.id)).toBe(1)
  expect(String(left.rows[0]?.['ticked_by'])).toBe(grace.user.id)
}

/** The row of the lesson titled `title` in the course list. */
const lessonRow = (page: Page, title: string) =>
  page.locator('#lessons li', { has: page.getByText(title, { exact: true }) })

/**
 * The completions the records API answers, as `[lesson, member]` pairs. A
 * relationship reads back as its id's text, `'3'`, as on every records read.
 */
const completionsOf = async (
  request: APIRequestContext
): Promise<readonly (readonly [unknown, unknown])[]> => {
  const response = await request.get('/api/tables/completions/records')
  expect(response.status()).toBe(200)
  const body = (await response.json()) as {
    records: { fields: { lesson: unknown; member: unknown } }[]
  }
  return body.records.map((record) => [record.fields.lesson, record.fields.member] as const)
}

/**
 * On a card that links to its course, a toggle button inside it keeps its
 * press: the mouse and Enter both toggle without leaving the catalogue, and a
 * click on the card outside the button still follows the link (the control
 * that proves the card IS a link). Starts and ends on a card offering "Enrol".
 */
const expectButtonKeepsOffCardLink = async (page: Page, card: Locator) => {
  await card.getByRole('button', { name: 'Enrol' }).click()
  await expect(card.getByRole('button', { name: 'Leave' })).toBeVisible()
  await expect(page).toHaveURL(/\/catalogue$/)
  await card.getByRole('button', { name: 'Leave' }).focus()
  await page.keyboard.press('Enter')
  await expect(card.getByRole('button', { name: 'Enrol' })).toBeVisible()
  await expect(page).toHaveURL(/\/catalogue$/)
  await card.getByRole('heading', { name: 'Writing for the web' }).click()
  await expect(page).toHaveURL(/\/courses\/2$/)
}

/** Record that `memberId` completed `lessonId`, through the records API. */
const complete = async (request: APIRequestContext, lessonId: number, memberId: string) => {
  const response = await request.post('/api/tables/completions/records', {
    data: { fields: { lesson: lessonId, member: memberId } },
  })
  expect(response.status(), await response.text()).toBe(201)
}

test.describe('US-PAGES-DATA-COMPONENTS-DATA-LIST-VIEWER-OWN-ROW: the reader’s own row on each item', () => {
  test(
    'APP-LIST-VIEWER-OWN-ROW-001: each list item shows the reader’s own related row and only hers, so two readers of the same lessons see their own completions',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember, signIn }) => {
      // GIVEN: four lessons; Ada completed the first two, Grace only the third
      await startServerWithSchema(courseApp)
      await executeQuery(LESSON_ROWS)
      const ada = await createAuthenticatedMember(ADA)
      await complete(page.request, 1, ada.user.id)
      await complete(page.request, 2, ada.user.id)
      const grace = await createAuthenticatedMember(GRACE)
      await complete(page.request, 3, grace.user.id)

      // WHEN: Ada opens the course
      await signIn(ADA)
      await page.goto('/course')

      // THEN: her two lessons are marked complete, offering to undo
      for (const title of ['Install the tools', 'Your first page']) {
        await expect(lessonRow(page, title).getByTestId('done-mark')).toBeVisible()
        await expect(
          lessonRow(page, title).getByRole('button', { name: 'Mark not complete' })
        ).toBeVisible()
      }

      // AND: the lesson Grace completed is NOT marked for Ada — another
      // reader's row is never joined — and offers to mark it complete
      await expect(lessonRow(page, 'Bind a table').getByTestId('done-mark')).toHaveCount(0)
      await expect(
        lessonRow(page, 'Bind a table').getByRole('button', { name: 'Mark complete' })
      ).toBeVisible()
      await expect(lessonRow(page, 'Ship it').getByTestId('done-mark')).toHaveCount(0)

      // WHEN: Grace opens the same course
      await signIn(GRACE)
      await page.goto('/course')

      // THEN: only her one lesson is marked complete
      await expect(page.locator('#lessons').getByTestId('done-mark')).toHaveCount(1)
      await expect(lessonRow(page, 'Bind a table').getByTestId('done-mark')).toBeVisible()
      await expect(lessonRow(page, 'Install the tools').getByTestId('done-mark')).toHaveCount(0)
    }
  )

  test(
    'APP-LIST-VIEWER-OWN-ROW-002: a crud toggle on an item creates the reader’s own row, filling its link and person, and deletes that row and no other when pressed again',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember, signIn }) => {
      // GIVEN: Grace completed "Bind a table"; Ada has completed nothing
      await startServerWithSchema(courseApp)
      await executeQuery(LESSON_ROWS)
      const grace = await createAuthenticatedMember(GRACE)
      await complete(page.request, 3, grace.user.id)
      const ada = await createAuthenticatedMember(ADA)
      await signIn(ADA)
      await page.goto('/course')

      // WHEN: Ada marks "Bind a table" complete
      const row = lessonRow(page, 'Bind a table')
      await row.getByRole('button', { name: 'Mark complete' }).click()

      // THEN: the item shows it complete, without a reload
      await expect(row.getByTestId('done-mark')).toBeVisible()
      await expect(row.getByRole('button', { name: 'Mark not complete' })).toBeVisible()

      // AND: exactly one row was written for her, naming the lesson and her,
      // beside Grace's untouched one
      const afterTick = await completionsOf(page.request)
      expect(afterTick).toHaveLength(2)
      expect(afterTick.filter(([, member]) => member === ada.user.id)).toEqual([['3', ada.user.id]])
      expect(afterTick.filter(([, member]) => member === grace.user.id)).toEqual([
        ['3', grace.user.id],
      ])

      // WHEN: she presses the item again
      await row.getByRole('button', { name: 'Mark not complete' }).click()

      // THEN: her row is gone and the item offers to mark it complete again
      await expect(row.getByRole('button', { name: 'Mark complete' })).toBeVisible()
      await expect(row.getByTestId('done-mark')).toHaveCount(0)

      // AND: Grace's completion of the same lesson is still there — the toggle
      // deletes the reader's row and never another's
      expect(await completionsOf(page.request)).toEqual([['3', grace.user.id]])
    }
  )

  test(
    'APP-LIST-VIEWER-OWN-ROW-003: a reader without create permission on the related table who presses the toggle writes nothing and is told the action failed, and the records API refuses her create with 404',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedViewer }) => {
      // GIVEN: Léo is a viewer — he reads the course and the completions, and
      // may create none
      await startServerWithSchema(courseApp)
      await executeQuery(LESSON_ROWS)
      const leo = await createAuthenticatedViewer(LEO)
      await page.goto('/course')

      // WHEN: he presses "Mark complete" on the first lesson
      const row = lessonRow(page, 'Install the tools')
      await row.getByRole('button', { name: 'Mark complete' }).click()

      // THEN: he is told it failed, through the action's error answer
      await expect(
        page.locator('[data-toast]', { hasText: 'You may not mark lessons complete.' })
      ).toBeVisible()

      // AND: the item does not claim a completion, and none was written
      await expect(row.getByTestId('done-mark')).toHaveCount(0)
      expect(await completionsOf(page.request)).toEqual([])

      // AND: the records API answers his create as it answers a table he
      // cannot write — 404, never 403 (anti-enumeration) — and still writes nothing
      const direct = await page.request.post('/api/tables/completions/records', {
        data: { fields: { lesson: 1, member: leo.user.id } },
      })
      expect(direct.status()).toBe(404)
      expect(await completionsOf(page.request)).toEqual([])
    }
  )

  test(
    'APP-LIST-VIEWER-OWN-ROW-004: dataSource.mine on a component other than a list, a gallery or a progress bar is refused at boot, naming mine',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: the course app, with the same join declared on a grid
      const onGrid = {
        ...courseApp,
        pages: [
          {
            ...coursePage,
            components: [
              {
                type: 'table' as const,
                props: { id: 'lesson-grid' },
                dataSource: {
                  table: 'lessons',
                  mine: { table: 'completions', link: 'lesson', user: 'member', as: 'done' },
                },
              },
            ],
          },
        ],
      }

      // WHEN: the app boots
      // THEN: it is refused, the message naming `mine` and the components that
      // honour it
      await expect(startServerWithSchema(onGrid)).rejects.toThrow(/mine/)
      await expect(startServerWithSchema(onGrid)).rejects.toThrow(/list|gallery|progress/)

      // AND (control): the same join on the course's list boots
      await startServerWithSchema(courseApp)
    }
  )

  test(
    'APP-LIST-VIEWER-OWN-ROW-005: a gallery joins the reader’s own row onto each card, so an enrol button inside a card enrols her in that course and a leave button removes her',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember, signIn }) => {
      // GIVEN: two courses, and a gallery of them joining the reader's
      // enrolment; Grace is enrolled in "Data modelling", Ada in nothing
      await startServerWithSchema(catalogueApp)
      await executeQuery(CATALOGUE_ROWS)
      const grace = await createAuthenticatedMember(GRACE)
      const enrolled = await page.request.post('/api/tables/enrolments/records', {
        data: { fields: { course: 1, member: grace.user.id } },
      })
      expect(enrolled.status()).toBe(201)
      const ada = await createAuthenticatedMember(ADA)
      await signIn(ADA)

      // WHEN: Ada opens the catalogue
      await page.goto('/catalogue')
      const card = (title: string) =>
        page.locator('#courses [data-role="gallery-card"]', { hasText: title })

      // THEN: every card offers her to enrol — Grace's enrolment is not hers
      await expect(card('Data modelling').getByRole('button', { name: 'Enrol' })).toBeVisible()
      await expect(card('Data modelling').getByRole('button', { name: 'Leave' })).toHaveCount(0)

      // WHEN: she enrols in "Writing for the web"
      await card('Writing for the web').getByRole('button', { name: 'Enrol' }).click()

      // THEN: that card now offers to leave, and her enrolment is stored
      await expect(card('Writing for the web').getByRole('button', { name: 'Leave' })).toBeVisible()
      const listed = await page.request.get('/api/tables/enrolments/records')
      const pairs = (
        (await listed.json()) as { records: { fields: { course: unknown; member: unknown } }[] }
      ).records.map((record) => [record.fields.course, record.fields.member])
      expect(pairs).toContainEqual(['2', ada.user.id])
      expect(pairs).toContainEqual(['1', grace.user.id])
      expect(pairs).toHaveLength(2)

      // WHEN: she leaves it again
      await card('Writing for the web').getByRole('button', { name: 'Leave' }).click()

      // THEN: the card offers to enrol, her enrolment is gone, Grace's stays
      await expect(card('Writing for the web').getByRole('button', { name: 'Enrol' })).toBeVisible()
      const after = await page.request.get('/api/tables/enrolments/records')
      expect(
        (
          (await after.json()) as { records: { fields: { course: unknown; member: unknown } }[] }
        ).records.map((record) => [record.fields.course, record.fields.member])
      ).toEqual([['1', grace.user.id]])

      await test.step('a button press stays off the card link around it', async () => {
        await expectButtonKeepsOffCardLink(page, card('Writing for the web'))
      })
    }
  )

  test(
    'APP-LIST-VIEWER-OWN-ROW-006: a field of the reader’s own joined row reads in the item’s text as $record.<as>.<field>, her note and her shelf’s name, and reads empty on an item she has no row for',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember, signIn }) => {
      // GIVEN: a reading list joining each reader's own bookmark of a book —
      // her note, and the shelf she filed it on (a relationship). `$record.mark`
      // stays the bookmark's id (the visibility rule below reads it); a field
      // of the bookmark is read one level down, `$record.mark.<field>`
      await startServerWithSchema({
        name: 'reading-list',
        auth: { strategies: [{ type: 'emailAndPassword' as const }] },
        tables: readingListTables(1),
        pages: [readingPage],
      })
      await executeQuery([
        "INSERT INTO books (id, title) VALUES (1, 'Middlemarch'), (2, 'Dune'), (3, 'Beloved')",
        "INSERT INTO shelves (id, name) VALUES (1, 'Favourites'), (2, 'To lend')",
      ])

      // AND: Grace bookmarked Middlemarch on "To lend" — another reader's
      // bookmark of the same book, which Ada's item must never read
      const grace = await createAuthenticatedMember(GRACE)
      const graceMark = await page.request.post('/api/tables/bookmarks/records', {
        data: { fields: { book: 1, reader: grace.user.id, note: 'Lend to Ada', shelf: 2 } },
      })
      expect(graceMark.status(), await graceMark.text()).toBe(201)

      // AND: Ada bookmarked Middlemarch and Dune on "Favourites", with notes
      const ada = await createAuthenticatedMember(ADA)
      for (const [book, note] of [
        [1, 'Reread chapter 15'],
        [2, 'Start in August'],
      ] as const) {
        const created = await page.request.post('/api/tables/bookmarks/records', {
          data: { fields: { book, reader: ada.user.id, note, shelf: 1 } },
        })
        expect(created.status(), await created.text()).toBe(201)
      }

      // WHEN: Ada opens her reading list
      await signIn(ADA)
      await page.goto('/reading')
      const item = (title: string) =>
        page.locator('#books li', { has: page.getByRole('heading', { name: title }) })

      // THEN: each book she bookmarked reads HER note and her shelf's name —
      // not Grace's note, and the shelf's display field, never its id
      await expect(item('Middlemarch').getByTestId('note')).toHaveText('Note: Reread chapter 15')
      await expect(item('Middlemarch').getByTestId('shelf')).toHaveText('On Favourites')
      await expect(item('Dune').getByTestId('note')).toHaveText('Note: Start in August')
      await expect(item('Dune').getByTestId('shelf')).toHaveText('On Favourites')

      // AND: the book she has no bookmark for reads an empty note — not the
      // literal token — and the shelf line its visibility rule drops
      await expect(item('Beloved').getByTestId('note')).toHaveText('Note:')
      await expect(item('Beloved').getByTestId('shelf')).toHaveCount(0)
      await expect(page.locator('#books')).not.toContainText('$record')

      // WHEN: Grace opens the same list
      await signIn(GRACE)
      await page.goto('/reading')

      // THEN: Middlemarch reads her own note and shelf, Dune reads none
      await expect(item('Middlemarch').getByTestId('note')).toHaveText('Note: Lend to Ada')
      await expect(item('Middlemarch').getByTestId('shelf')).toHaveText('On To lend')
      await expect(item('Dune').getByTestId('note')).toHaveText('Note:')
    }
  )

  test(
    'APP-LIST-VIEWER-OWN-ROW-007: on a collection item page, a list joining the reader’s own row reads $record.<as>.<field> of her row for the item the page shows, and reads empty where she has none',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember, signIn }) => {
      // GIVEN: the reading list with one page per book (a collection page),
      // on which a list of that one book joins the reader's own bookmark of
      // it as `mark` — the page's `$record` is the book, the item's
      // `$record.mark.<field>` her bookmark
      await startServerWithSchema({
        name: 'reading-list',
        auth: { strategies: [{ type: 'emailAndPassword' as const }] },
        tables: readingListTables(1),
        pages: [bookPage],
      })
      await executeQuery([
        "INSERT INTO books (id, title) VALUES (1, 'Middlemarch'), (2, 'Dune')",
        "INSERT INTO shelves (id, name) VALUES (1, 'Favourites'), (2, 'To lend')",
      ])

      // AND: Grace bookmarked Middlemarch on "To lend", Ada on "Favourites"
      const grace = await createAuthenticatedMember(GRACE)
      const graceMark = await page.request.post('/api/tables/bookmarks/records', {
        data: { fields: { book: 1, reader: grace.user.id, note: 'Lend to Ada', shelf: 2 } },
      })
      expect(graceMark.status(), await graceMark.text()).toBe(201)
      const ada = await createAuthenticatedMember(ADA)
      const adaMark = await page.request.post('/api/tables/bookmarks/records', {
        data: { fields: { book: 1, reader: ada.user.id, note: 'Reread chapter 15', shelf: 1 } },
      })
      expect(adaMark.status(), await adaMark.text()).toBe(201)

      // WHEN: Ada opens Middlemarch's page
      await signIn(ADA)
      expect((await page.goto('/books/1'))?.status()).toBe(200)

      // THEN: the page names the book, and its list reads HER note and her
      // shelf's name — not Grace's, and the shelf's display field, never its id
      await expect(page.getByRole('heading', { name: 'Middlemarch' })).toBeVisible()
      await expect(page.getByTestId('book-note')).toHaveText('Your note: Reread chapter 15')
      await expect(page.getByTestId('book-shelf')).toHaveText('Filed on Favourites')

      // WHEN: she opens Dune's page, a book she has not bookmarked
      expect((await page.goto('/books/2'))?.status()).toBe(200)

      // THEN: her note reads empty — no literal token — and the shelf line
      // its visibility rule drops
      await expect(page.getByTestId('book-note')).toHaveText('Your note:')
      await expect(page.getByTestId('book-shelf')).toHaveCount(0)
      await expect(page.locator('#my-bookmark')).not.toContainText('$record')

      // WHEN: Grace opens Middlemarch's page
      await signIn(GRACE)
      await page.goto('/books/1')

      // THEN: it reads her own note and shelf
      await expect(page.getByTestId('book-note')).toHaveText('Your note: Lend to Ada')
      await expect(page.getByTestId('book-shelf')).toHaveText('Filed on To lend')
    }
  )

  test(
    'APP-LIST-VIEWER-OWN-ROW-009: a to-do list on a page draws each step the reader ticked struck through, and the ticks she wrote, held in a table with a created-by field, are deleted with her account while another reader’s stay',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember, signIn }) => {
      // GIVEN: an onboarding checklist of three steps, each reader's ticks in
      // a table naming the reader and, through a created-by field, its author
      await startServerWithSchema(checklistApp)
      await executeQuery(STEP_ROWS)

      // WHEN: Ada ticks and unticks steps, then her account is erased
      // THEN: her ticked steps were struck through, and the erasure deleted
      // the ticks she wrote and kept Grace's
      await expectChecklistTicksStruckAndErased(
        page,
        executeQuery,
        createAuthenticatedMember,
        signIn
      )
    }
  )

  test(
    'APP-LIST-VIEWER-OWN-ROW-010: a crud toggle whose onSuccess is split into created and deleted shows the created toast on the press that makes her row and the deleted toast on the press that removes it, while a plain onSuccess shows on both',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember, signIn }) => {
      // GIVEN: the course with one toggle per lesson, its success split by
      // direction; Ada has completed nothing yet
      await startServerWithSchema(splitToastApp)
      await executeQuery(LESSON_ROWS)
      const ada = await createAuthenticatedMember(ADA)
      await signIn(ADA)
      await page.goto('/course')
      const toggle = () => lessonRow(page, 'Bind a table').getByRole('button', { name: 'Done' })
      await expect(toggle()).toHaveAttribute('aria-pressed', 'false')

      // WHEN: she presses the toggle of "Bind a table"
      await toggle().click()

      // THEN: the press created her completion, and the created toast says so
      await expect(
        page.locator('[data-toast]', { hasText: 'Lesson marked complete' })
      ).toBeVisible()
      await expect(
        page.locator('[data-toast]', { hasText: 'Lesson back on your list' })
      ).toHaveCount(0)
      await expect(toggle()).toHaveAttribute('aria-pressed', 'true')
      expect(await completionsOf(page.request)).toEqual([['3', ada.user.id]])

      // WHEN: she presses it again
      await toggle().click()

      // THEN: the press deleted her completion, and the deleted toast says so
      await expect(
        page.locator('[data-toast]', { hasText: 'Lesson back on your list' })
      ).toBeVisible()
      await expect(toggle()).toHaveAttribute('aria-pressed', 'false')
      expect(await completionsOf(page.request)).toEqual([])

      // AND (control): a plain onSuccess still shows its one toast after
      // either direction
      await page.goto('/course-plain')
      const plain = () => lessonRow(page, 'Ship it').getByRole('button', { name: 'Done' })
      await plain().click()
      await expect(page.locator('[data-toast]', { hasText: 'Progress saved' })).toHaveCount(1)
      await expect(plain()).toHaveAttribute('aria-pressed', 'true')
      await page.goto('/course-plain')
      await plain().click()
      await expect(page.locator('[data-toast]', { hasText: 'Progress saved' })).toHaveCount(1)
      await expect(plain()).toHaveAttribute('aria-pressed', 'false')
      expect(await completionsOf(page.request)).toEqual([])
    }
  )

  test(
    'APP-LIST-VIEWER-OWN-ROW-011: when a toggle pressed from the keyboard moves its row in a sorted list, the focus follows that record’s toggle, so a second Enter acts on the same record',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember, signIn }) => {
      // GIVEN: three ideas with no vote yet, so the board reads them by title
      await startServerWithSchema(ideaBoardApp)
      await executeQuery(
        "INSERT INTO ideas (id, title) VALUES (1, 'Alpha: a dust extractor'), (2, 'Bravo: a second lathe'), (3, 'Charlie: a wall of clamps')"
      )
      await createAuthenticatedMember(ADA)
      await signIn(ADA)
      await page.goto('/ideas')
      await expect
        .poll(() => ideasInOrder(page))
        .toEqual([
          'Alpha: a dust extractor (0)',
          'Bravo: a second lathe (0)',
          'Charlie: a wall of clamps (0)',
        ])
      const charlie = page.getByRole('button', { name: 'Vote for Charlie: a wall of clamps' })

      // WHEN: Ada moves the keyboard focus to Charlie's vote, the third row, and presses Enter
      await charlie.focus()
      await page.keyboard.press('Enter')

      // THEN (control): Charlie has her vote and moves to the top of the board
      await expect
        .poll(() => ideasInOrder(page))
        .toEqual([
          'Charlie: a wall of clamps (1)',
          'Alpha: a dust extractor (0)',
          'Bravo: a second lathe (0)',
        ])
      await expect(charlie).toHaveAttribute('aria-pressed', 'true')

      // AND: the focus followed Charlie's vote to its new place, not the third row
      await expect.poll(() => focusedVote(page)).toBe('Vote for Charlie: a wall of clamps')

      // WHEN: she presses Enter again
      await page.keyboard.press('Enter')

      // THEN: the second press took back Charlie's vote, and voted for no other idea
      await expect(charlie).toHaveAttribute('aria-pressed', 'false')
      await expect
        .poll(
          async () => (await executeQuery('SELECT idea FROM votes WHERE deleted_at IS NULL')).rows
        )
        .toEqual([])
      await expect
        .poll(() => ideasInOrder(page))
        .toEqual([
          'Alpha: a dust extractor (0)',
          'Bravo: a second lathe (0)',
          'Charlie: a wall of clamps (0)',
        ])
    }
  )

  // ── @regression ──────────────────────────────────────────────────────────

  test(
    'APP-LIST-VIEWER-OWN-ROW-008: a crud toggle with mine says through aria-pressed whether the reader’s row exists, updates it after the write, and keeps its translated name in the page language',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember, signIn }) => {
      // GIVEN: the bilingual course, one toggle per lesson; Ada completed the first lesson
      await startServerWithSchema(bilingualToggleApp)
      await executeQuery(LESSON_ROWS)
      const ada = await createAuthenticatedMember(ADA)
      await complete(page.request, 1, ada.user.id)

      // WHEN: Ada reads the course in French
      await signIn(ADA)
      await page.goto('/fr/course')
      const done = lessonRow(page, 'Install the tools').getByRole('button')
      const pending = lessonRow(page, 'Bind a table').getByRole('button')

      // THEN: each toggle is named in French and says whether her row exists
      await expect(done).toHaveAccessibleName(TOGGLE_NAME.fr)
      await expect(done).toHaveAttribute('aria-pressed', 'true')
      await expect(pending).toHaveAccessibleName(TOGGLE_NAME.fr)
      await expect(pending).toHaveAttribute('aria-pressed', 'false')

      // WHEN: she presses the toggle of a lesson she has not completed
      await pending.click()

      // THEN: once the list is drawn again, it reads pressed, still in French,
      //       and her completion of that lesson was written
      await expect(lessonRow(page, 'Bind a table').getByRole('button')).toHaveAttribute(
        'aria-pressed',
        'true'
      )
      await expect(lessonRow(page, 'Bind a table').getByRole('button')).toHaveAccessibleName(
        TOGGLE_NAME.fr
      )
      await expect(lessonRow(page, 'Install the tools').getByRole('button')).toHaveAccessibleName(
        TOGGLE_NAME.fr
      )
      expect(await completionsOf(page.request)).toEqual([
        ['1', ada.user.id],
        ['3', ada.user.id],
      ])

      // WHEN: she presses it again
      await lessonRow(page, 'Bind a table').getByRole('button').click()

      // THEN: it reads not pressed, still in French, and her completion is gone
      await expect(lessonRow(page, 'Bind a table').getByRole('button')).toHaveAttribute(
        'aria-pressed',
        'false'
      )
      await expect(lessonRow(page, 'Bind a table').getByRole('button')).toHaveAccessibleName(
        TOGGLE_NAME.fr
      )
      expect(await completionsOf(page.request)).toEqual([['1', ada.user.id]])

      // AND (control): the English page names the same toggle in English
      await page.goto('/en/course')
      await expect(lessonRow(page, 'Install the tools').getByRole('button')).toHaveAccessibleName(
        TOGGLE_NAME.en
      )
      await expect(lessonRow(page, 'Install the tools').getByRole('button')).toHaveAttribute(
        'aria-pressed',
        'true'
      )
    }
  )

  test(
    'APP-LIST-VIEWER-OWN-ROW-REGRESSION: readers tick and untick their own lessons, a viewer is refused, a grid may not join, and a catalogue enrols and un-enrols',
    { tag: ['@regression', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      signIn,
    }) => {
      // GIVEN: one boot of the course serves the first three steps, and the
      // reading list of steps 006 and 007 rides beside it
      await startServerWithSchema({
        ...courseApp,
        tables: [...courseApp.tables, ...readingListTables(courseApp.tables.length + 1)],
        pages: [...courseApp.pages, readingPage, bookPage],
      })
      await executeQuery(LESSON_ROWS)
      const ada = await createAuthenticatedMember(ADA)
      await complete(page.request, 1, ada.user.id)
      const grace = await createAuthenticatedMember(GRACE)
      await complete(page.request, 3, grace.user.id)

      await test.step('APP-LIST-VIEWER-OWN-ROW-001: each reader sees her own completions only', async () => {
        await signIn(ADA)
        await page.goto('/course')
        await expect(lessonRow(page, 'Install the tools').getByTestId('done-mark')).toBeVisible()
        await expect(lessonRow(page, 'Bind a table').getByTestId('done-mark')).toHaveCount(0)
      })

      await test.step('APP-LIST-VIEWER-OWN-ROW-002: the toggle creates her row, then deletes it and no other', async () => {
        const row = lessonRow(page, 'Bind a table')
        await row.getByRole('button', { name: 'Mark complete' }).click()
        await expect(row.getByTestId('done-mark')).toBeVisible()
        await row.getByRole('button', { name: 'Mark not complete' }).click()
        await expect(row.getByRole('button', { name: 'Mark complete' })).toBeVisible()
        expect(await completionsOf(page.request)).toEqual([
          ['1', ada.user.id],
          ['3', grace.user.id],
        ])
      })

      await test.step('APP-LIST-VIEWER-OWN-ROW-003: a viewer writes nothing, is told so, and the API answers 404', async () => {
        const leo = await createAuthenticatedViewer(LEO)
        await page.goto('/course')
        await lessonRow(page, 'Ship it').getByRole('button', { name: 'Mark complete' }).click()
        await expect(
          page.locator('[data-toast]', { hasText: 'You may not mark lessons complete.' })
        ).toBeVisible()
        const direct = await page.request.post('/api/tables/completions/records', {
          data: { fields: { lesson: 4, member: leo.user.id } },
        })
        expect(direct.status()).toBe(404)
        expect(await completionsOf(page.request)).toHaveLength(2)
      })

      await test.step('APP-LIST-VIEWER-OWN-ROW-006: a field of her own joined row reads as $record.<as>.<field>', async () => {
        await executeQuery([
          "INSERT INTO books (id, title) VALUES (1, 'Middlemarch'), (2, 'Dune'), (3, 'Beloved')",
          "INSERT INTO shelves (id, name) VALUES (1, 'Favourites'), (2, 'To lend')",
        ])
        const bookmark = async (fields: Readonly<Record<string, unknown>>): Promise<void> => {
          const created = await page.request.post('/api/tables/bookmarks/records', {
            data: { fields },
          })
          expect(created.status(), await created.text()).toBe(201)
        }
        await signIn(GRACE)
        await bookmark({ book: 1, reader: grace.user.id, note: 'Lend to Ada', shelf: 2 })
        await signIn(ADA)
        await bookmark({ book: 1, reader: ada.user.id, note: 'Reread chapter 15', shelf: 1 })
        await bookmark({ book: 2, reader: ada.user.id, note: 'Start in August', shelf: 1 })
        await page.goto('/reading')
        const item = (title: string) =>
          page.locator('#books li', { has: page.getByRole('heading', { name: title }) })
        await expect(item('Middlemarch').getByTestId('note')).toHaveText('Note: Reread chapter 15')
        await expect(item('Middlemarch').getByTestId('shelf')).toHaveText('On Favourites')
        await expect(item('Dune').getByTestId('shelf')).toHaveText('On Favourites')
        await expect(item('Beloved').getByTestId('note')).toHaveText('Note:')
        await expect(item('Beloved').getByTestId('shelf')).toHaveCount(0)
        await expect(page.locator('#books')).not.toContainText('$record')
        await signIn(GRACE)
        await page.goto('/reading')
        await expect(item('Middlemarch').getByTestId('note')).toHaveText('Note: Lend to Ada')
        await expect(item('Middlemarch').getByTestId('shelf')).toHaveText('On To lend')
        await expect(item('Dune').getByTestId('note')).toHaveText('Note:')
      })

      await test.step('APP-LIST-VIEWER-OWN-ROW-007: on a collection item page, a list joining her row reads $record.<as>.<field>', async () => {
        await page.goto('/books/1')
        await expect(page.getByTestId('book-note')).toHaveText('Your note: Lend to Ada')
        await expect(page.getByTestId('book-shelf')).toHaveText('Filed on To lend')
        await signIn(ADA)
        await page.goto('/books/1')
        await expect(page.getByTestId('book-note')).toHaveText('Your note: Reread chapter 15')
        await page.goto('/books/2')
        await expect(page.getByTestId('book-note')).toHaveText('Your note: Start in August')
        await page.goto('/books/3')
        await expect(page.getByTestId('book-note')).toHaveText('Your note:')
        await expect(page.getByTestId('book-shelf')).toHaveCount(0)
        await expect(page.locator('#my-bookmark')).not.toContainText('$record')
      })

      await test.step('APP-LIST-VIEWER-OWN-ROW-004: a grid joining the reader row is refused at boot', async () => {
        const onGrid = {
          ...courseApp,
          pages: [
            {
              ...coursePage,
              components: [
                {
                  type: 'table' as const,
                  dataSource: {
                    table: 'lessons',
                    mine: { table: 'completions', link: 'lesson', user: 'member', as: 'done' },
                  },
                },
              ],
            },
          ],
        }
        await expect(startServerWithSchema(onGrid, { freshDatabase: true })).rejects.toThrow(/mine/)
      })

      await test.step('APP-LIST-VIEWER-OWN-ROW-005: a catalogue enrols her and lets her leave', async () => {
        // A different app: reboot on a fresh database
        await startServerWithSchema(catalogueApp, { freshDatabase: true })
        await executeQuery(CATALOGUE_ROWS)
        await createAuthenticatedMember(ADA)
        await page.goto('/catalogue')
        const card = page.locator('#courses [data-role="gallery-card"]', {
          hasText: 'Writing for the web',
        })
        await card.getByRole('button', { name: 'Enrol' }).click()
        await expect(card.getByRole('button', { name: 'Leave' })).toBeVisible()
        await card.getByRole('button', { name: 'Leave' }).click()
        await expect(card.getByRole('button', { name: 'Enrol' })).toBeVisible()
        await expectButtonKeepsOffCardLink(page, card)
      })

      await test.step('APP-LIST-VIEWER-OWN-ROW-008: a crud toggle with mine says through aria-pressed whether her row exists', async () => {
        // A different app: reboot on a fresh database
        await startServerWithSchema(bilingualToggleApp, { freshDatabase: true })
        await executeQuery(LESSON_ROWS)
        const ada = await createAuthenticatedMember(ADA)
        await complete(page.request, 1, ada.user.id)
        await signIn(ADA)
        await page.goto('/fr/course')
        const toggle = (title: string) => lessonRow(page, title).getByRole('button')
        await expect(toggle('Install the tools')).toHaveAttribute('aria-pressed', 'true')
        await expect(toggle('Bind a table')).toHaveAttribute('aria-pressed', 'false')
        await toggle('Bind a table').click()
        await expect(toggle('Bind a table')).toHaveAttribute('aria-pressed', 'true')
        await expect(toggle('Bind a table')).toHaveAccessibleName(TOGGLE_NAME.fr)
        await toggle('Bind a table').click()
        await expect(toggle('Bind a table')).toHaveAttribute('aria-pressed', 'false')
        expect(await completionsOf(page.request)).toEqual([['1', ada.user.id]])
      })

      await test.step('APP-LIST-VIEWER-OWN-ROW-009: a to-do list strikes her ticked steps, and her ticks go with her account', async () => {
        // A different app: reboot on a fresh database
        await startServerWithSchema(checklistApp, { freshDatabase: true })
        await executeQuery(STEP_ROWS)
        await expectChecklistTicksStruckAndErased(
          page,
          executeQuery,
          createAuthenticatedMember,
          signIn
        )
      })

      await test.step('APP-LIST-VIEWER-OWN-ROW-010: a toggle split by direction says created on the press that makes her row and deleted on the one that removes it', async () => {
        // A different app: reboot on a fresh database
        await startServerWithSchema(splitToastApp, { freshDatabase: true })
        await executeQuery(LESSON_ROWS)
        const ada = await createAuthenticatedMember(ADA)
        await signIn(ADA)
        await page.goto('/course')
        const toggle = () => lessonRow(page, 'Bind a table').getByRole('button', { name: 'Done' })
        await toggle().click()
        await expect(
          page.locator('[data-toast]', { hasText: 'Lesson marked complete' })
        ).toBeVisible()
        await expect(toggle()).toHaveAttribute('aria-pressed', 'true')
        expect(await completionsOf(page.request)).toEqual([['3', ada.user.id]])
        await toggle().click()
        await expect(
          page.locator('[data-toast]', { hasText: 'Lesson back on your list' })
        ).toBeVisible()
        await expect(toggle()).toHaveAttribute('aria-pressed', 'false')
        await page.goto('/course-plain')
        const plain = () => lessonRow(page, 'Ship it').getByRole('button', { name: 'Done' })
        await plain().click()
        await expect(page.locator('[data-toast]', { hasText: 'Progress saved' })).toHaveCount(1)
        await expect(plain()).toHaveAttribute('aria-pressed', 'true')
      })

      await test.step('APP-LIST-VIEWER-OWN-ROW-011: a toggle pressed from the keyboard that moves its row keeps the focus on that record, so a second Enter acts on it', async () => {
        // A different app: reboot on a fresh database
        await startServerWithSchema(ideaBoardApp, { freshDatabase: true })
        await executeQuery(
          "INSERT INTO ideas (id, title) VALUES (1, 'Alpha: a dust extractor'), (2, 'Bravo: a second lathe'), (3, 'Charlie: a wall of clamps')"
        )
        await createAuthenticatedMember(ADA)
        await signIn(ADA)
        await page.goto('/ideas')
        await expect
          .poll(() => ideasInOrder(page))
          .toEqual([
            'Alpha: a dust extractor (0)',
            'Bravo: a second lathe (0)',
            'Charlie: a wall of clamps (0)',
          ])
        const charlie = page.getByRole('button', { name: 'Vote for Charlie: a wall of clamps' })
        await charlie.focus()
        await page.keyboard.press('Enter')
        await expect
          .poll(() => ideasInOrder(page))
          .toEqual([
            'Charlie: a wall of clamps (1)',
            'Alpha: a dust extractor (0)',
            'Bravo: a second lathe (0)',
          ])
        await expect(charlie).toHaveAttribute('aria-pressed', 'true')
        await expect.poll(() => focusedVote(page)).toBe('Vote for Charlie: a wall of clamps')
        await page.keyboard.press('Enter')
        await expect(charlie).toHaveAttribute('aria-pressed', 'false')
        await expect
          .poll(
            async () => (await executeQuery('SELECT idea FROM votes WHERE deleted_at IS NULL')).rows
          )
          .toEqual([])
        await expect
          .poll(() => ideasInOrder(page))
          .toEqual([
            'Alpha: a dust extractor (0)',
            'Bravo: a second lathe (0)',
            'Charlie: a wall of clamps (0)',
          ])
      })
    }
  )
})
