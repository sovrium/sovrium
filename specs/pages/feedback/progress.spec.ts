/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { APIRequestContext, Locator } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Progress Component
 *
 */

/**
 * APP-PAGES-PROGRESS-005..008 — a course platform. Each course page is a
 * collection page; its progress bar counts the course's lessons and, among
 * them, the ones the reader completed (her own `completions` rows, joined as
 * `done`).
 */
const coursePageOf = (extra: Record<string, unknown> = {}) => ({
  id: '1',
  name: 'course',
  path: '/courses/:slug',
  access: 'authenticated' as const,
  collection: { table: 'courses', slugField: 'slug' },
  meta: { lang: 'en-US', title: '$record.title', description: 'A course' },
  components: [
    { type: 'text' as const, element: 'h1' as const, content: '$record.title' },
    {
      type: 'progress' as const,
      props: { id: 'course-progress', label: 'Course progress' },
      showLabel: true,
      dataSource: {
        table: 'lessons',
        filter: [{ field: 'course', operator: 'eq' as const, value: '$record.id' }],
        mine: { table: 'completions', link: 'lesson', user: 'member', as: 'done' },
      },
      kpiAggregate: {
        function: 'ratio' as const,
        numerator: { filter: [{ field: 'done', operator: 'isNotEmpty' as const }] },
        denominator: { filter: [{ field: 'id', operator: 'isNotEmpty' as const }] },
      },
      labelTemplate: '{numerator} of {denominator} completed',
      ...extra,
    },
  ],
})

const courseProgressApp = {
  name: 'course-progress',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'courses',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'slug', type: 'single-line-text' as const },
      ],
      permissions: { read: 'authenticated' as const },
    },
    {
      id: 2,
      name: 'lessons',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        {
          id: 2,
          name: 'course',
          type: 'relationship' as const,
          relatedTable: 'courses',
          relationType: 'many-to-one' as const,
          displayField: 'title',
        },
      ],
      permissions: { read: 'authenticated' as const },
    },
    {
      id: 3,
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
      permissions: { read: 'authenticated' as const, create: 'authenticated' as const },
    },
  ],
  pages: [coursePageOf()],
}

/** "Data modelling" holds lessons 1-25; "Writing for the web" holds 26-30. */
const COURSE_ROWS = [
  "INSERT INTO courses (id, title, slug) VALUES (1, 'Data modelling', 'data-modelling'), (2, 'Writing for the web', 'writing-for-the-web')",
  `INSERT INTO lessons (id, title, course) VALUES ${Array.from(
    { length: 30 },
    (_, index) => `(${index + 1}, 'Lesson ${index + 1}', ${index < 25 ? 1 : 2})`
  ).join(', ')}`,
]

const PROGRESS_ADA = {
  email: 'ada@progress.example',
  password: 'AdaLearns123!',
  name: 'Ada Lovelace',
}
const PROGRESS_GRACE = {
  email: 'grace@progress.example',
  password: 'GraceLearns123!',
  name: 'Grace Hopper',
}

/** Record that `memberId` completed each of `lessonIds`, through the records API. */
const completeLessons = async (
  request: APIRequestContext,
  memberId: string,
  lessonIds: readonly number[]
): Promise<void> => {
  for (const lesson of lessonIds) {
    const response = await request.post('/api/tables/completions/records', {
      data: { fields: { lesson, member: memberId } },
    })
    expect(response.status(), await response.text()).toBe(201)
  }
}

/** How much of its track a bar's fill covers, from the laid-out boxes (0 to 1). */
const fillShareOf = async (track: Locator): Promise<number> => {
  const trackBox = await track.boundingBox()
  const fillBox = await track.locator('[data-slot="progress-indicator"]').boundingBox()
  expect(trackBox !== null, 'the track is laid out').toBe(true)
  // A fill drawn at 0 % may be laid out with no box at all
  if (fillBox === null || trackBox === null || trackBox.width === 0) return 0
  const visible = Math.max(
    0,
    Math.min(fillBox.x + fillBox.width, trackBox.x + trackBox.width) - trackBox.x
  )
  return Math.round((visible / trackBox.width) * 1000) / 1000
}

test.describe('US-PAGES-FEEDBACK-PROGRESS: Progress Component', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-PAGES-PROGRESS-001: type: progress renders a progress bar with value and max',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with a progress bar at 65%
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'upload',
            path: '/upload',
            components: [
              {
                type: 'progress',
                props: { id: 'upload-progress', label: 'Upload progress' },
                progressValue: 65,
                progressMax: 100,
              },
            ],
          },
        ],
      })

      // WHEN: user navigates to the page
      await page.goto('/upload')

      // THEN: the progress bar is visible with correct value
      const progressBar = page.getByRole('progressbar', { name: 'Upload progress' })
      await expect(progressBar).toBeVisible()
      await expect(progressBar).toHaveAttribute('aria-valuenow', '65')
      await expect(progressBar).toHaveAttribute('aria-valuemax', '100')
    }
  )

  test(
    'APP-PAGES-PROGRESS-002: showLabel: true displays the percentage text alongside the bar',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a progress bar with label display enabled
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'upload',
            path: '/upload',
            components: [
              {
                type: 'progress',
                props: { id: 'labeled-progress', label: 'Processing' },
                progressValue: 42,
                progressMax: 100,
                showLabel: true,
              },
            ],
          },
        ],
      })

      // WHEN: user navigates to the page
      await page.goto('/upload')

      // THEN: the percentage label "42%" is visible
      await expect(page.getByText('42%')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-PROGRESS-003: size: sm renders a thinner progress bar',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: two progress bars with different sizes for comparison
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'upload',
            path: '/upload',
            components: [
              {
                type: 'progress',
                props: { id: 'small-progress', label: 'Small progress' },
                progressValue: 50,
                progressMax: 100,
                size: 'sm',
              },
              {
                type: 'progress',
                props: { id: 'large-progress', label: 'Large progress' },
                progressValue: 75,
                progressMax: 100,
                size: 'lg',
              },
            ],
          },
        ],
      })

      // WHEN: user navigates to the page
      await page.goto('/upload')

      // THEN: both progress bars are visible
      await expect(page.getByRole('progressbar', { name: 'Small progress' })).toBeVisible()
      await expect(page.getByRole('progressbar', { name: 'Large progress' })).toBeVisible()

      // AND: the small bar is thinner (shorter height) than the large one
      const smallBox = await page.locator('#small-progress').boundingBox()
      const largeBox = await page.locator('#large-progress').boundingBox()
      if (smallBox && largeBox) {
        expect(smallBox.height).toBeLessThan(largeBox.height)
      }
    }
  )

  test(
    'APP-PAGES-PROGRESS-004: the bar names its row, track, fill and percentage as shadcn/ui does, with the progressbar role on the track',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: an import page showing how far a contacts import has got
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'import',
            path: '/import',
            components: [
              {
                type: 'progress',
                props: { id: 'import-progress', label: 'Contacts import' },
                progressValue: 42,
                progressMax: 100,
                showLabel: true,
              },
            ],
          },
        ],
      })

      // WHEN: user navigates to the page
      await page.goto('/import')

      // THEN: the progressbar role stays on the track, which names itself
      const track = page.getByRole('progressbar', { name: 'Contacts import' })
      await expect(track).toHaveAttribute('aria-valuenow', '42')
      await expect(track).toHaveAttribute('data-slot', 'progress-track')

      // AND: the row holding the track and the percentage is the `progress`
      const row = page.locator('[data-slot="progress"]').filter({ has: track })
      await expect(row).toHaveCount(1)

      // AND: the fill sits inside the track, and the percentage beside it —
      // in the row, not in the track a screen reader already reads as a value
      await expect(track.locator('[data-slot="progress-indicator"]')).toHaveCount(1)
      await expect(row.locator('[data-slot="progress-value"]')).toHaveText('42%')
      await expect(track.locator('[data-slot="progress-value"]')).toHaveCount(0)
    }
  )

  // ── a bar bound to records (dataSource + ratio) ──────────────────────────
  //
  // A course page shows how far the reader has got: "3 of 25 completed" and a
  // bar filled to match. The bar counts the course's lessons (the ratio's
  // denominator) and, among them, those the reader completed — the lessons
  // whose `mine` join, `done`, is not empty (the numerator). A second course's
  // lessons sit in the same table, so a denominator that forgot the course
  // filter would read 30, not 25.

  test(
    'APP-PAGES-PROGRESS-005: a bar bound to records through a ratio fills to the share of the denominator’s records that match the numerator, and its labelTemplate names both counts',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: "Data modelling" has 25 lessons, of which Ada completed 3
      await startServerWithSchema(courseProgressApp)
      await executeQuery(COURSE_ROWS)
      const ada = await createAuthenticatedMember(PROGRESS_ADA)
      await completeLessons(page.request, ada.user.id, [1, 2, 3])

      // WHEN: she opens the course page
      await page.goto('/courses/data-modelling')

      // THEN: the bar reports 3 of 25 to assistive technology
      const bar = page.getByRole('progressbar', { name: 'Course progress' })
      await expect(bar).toHaveAttribute('aria-valuenow', '3')
      await expect(bar).toHaveAttribute('aria-valuemax', '25')

      // AND: the label is the template filled with both counts
      await expect(page.locator('[data-slot="progress-value"]')).toHaveText('3 of 25 completed')

      // AND: the fill covers 12 % of the track
      expect(await fillShareOf(bar)).toBeCloseTo(0.12, 2)
    }
  )

  test(
    'APP-PAGES-PROGRESS-006: two readers of the same bound bar each see their own progress, because the numerator counts only the reader’s own related rows',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery, createAuthenticatedMember, signIn }) => {
      // GIVEN: Ada completed 3 lessons of the course, Grace 10
      await startServerWithSchema(courseProgressApp)
      await executeQuery(COURSE_ROWS)
      const ada = await createAuthenticatedMember(PROGRESS_ADA)
      await completeLessons(page.request, ada.user.id, [1, 2, 3])
      const grace = await createAuthenticatedMember(PROGRESS_GRACE)
      await completeLessons(page.request, grace.user.id, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10])

      // WHEN: Grace opens the course page
      await page.goto('/courses/data-modelling')

      // THEN: she sees her 10 of 25, 40 %
      const bar = page.getByRole('progressbar', { name: 'Course progress' })
      await expect(page.locator('[data-slot="progress-value"]')).toHaveText('10 of 25 completed')
      await expect(bar).toHaveAttribute('aria-valuenow', '10')
      expect(await fillShareOf(bar)).toBeCloseTo(0.4, 2)

      // WHEN: Ada opens the same page
      await signIn(PROGRESS_ADA)
      await page.goto('/courses/data-modelling')

      // THEN: she sees her own 3 of 25, never Grace's count nor the sum of both
      await expect(page.locator('[data-slot="progress-value"]')).toHaveText('3 of 25 completed')
      await expect(page.getByRole('progressbar', { name: 'Course progress' })).toHaveAttribute(
        'aria-valuenow',
        '3'
      )
    }
  )

  test(
    'APP-PAGES-PROGRESS-007: a bound bar whose denominator counts no record draws an empty bar and 0 of 0, with no division error',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: a course with no lesson yet
      await startServerWithSchema(courseProgressApp)
      await executeQuery([
        ...COURSE_ROWS,
        "INSERT INTO courses (id, title, slug) VALUES (3, 'Coming soon', 'coming-soon')",
      ])
      await createAuthenticatedMember(PROGRESS_ADA)

      // WHEN: a reader opens its page
      const response = await page.goto('/courses/coming-soon')

      // THEN: the page is served, the bar is drawn empty and says 0 of 0
      expect(response?.status()).toBe(200)
      const bar = page.getByRole('progressbar', { name: 'Course progress' })
      await expect(bar).toBeVisible()
      await expect(bar).toHaveAttribute('aria-valuenow', '0')
      await expect(page.locator('[data-slot="progress-value"]')).toHaveText('0 of 0 completed')
      expect(await fillShareOf(bar)).toBe(0)

      // AND: no figure of a failed division reaches the reader
      await expect(page.locator('body')).not.toContainText(/NaN|Infinity/)
    }
  )

  test(
    'APP-PAGES-PROGRESS-008: a bar declaring a written progressValue or progressMax beside a dataSource is refused at boot, naming both keys',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: the course page's bar, given a written value as well as its binding
      const twoAnswers = {
        ...courseProgressApp,
        pages: [
          {
            ...coursePageOf({ progressValue: 40, progressMax: 100 }),
          },
        ],
      }

      // WHEN: the app boots
      // THEN: it is refused, naming the written value and the binding
      await expect(startServerWithSchema(twoAnswers)).rejects.toThrow(/progressValue/)
      await expect(startServerWithSchema(twoAnswers)).rejects.toThrow(/dataSource/)

      // AND (control): the same bar without the written value boots
      await startServerWithSchema(courseProgressApp)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-PAGES-PROGRESS-REGRESSION: progress bar renders with value, label, and size variants',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery, createAuthenticatedMember, signIn }) => {
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'upload',
            path: '/upload',
            components: [
              {
                type: 'progress',
                props: { id: 'main-progress', label: 'File upload' },
                progressValue: 80,
                progressMax: 100,
                showLabel: true,
                size: 'default',
              },
              {
                type: 'progress',
                props: { id: 'small-progress', label: 'Small progress' },
                progressValue: 50,
                progressMax: 100,
                size: 'sm',
              },
              {
                type: 'progress',
                props: { id: 'large-progress', label: 'Large progress' },
                progressValue: 75,
                progressMax: 100,
                size: 'lg',
              },
            ],
          },
        ],
      })
      await page.goto('/upload')

      await test.step('APP-PAGES-PROGRESS-001: renders progress bar with value', async () => {
        const bar = page.getByRole('progressbar', { name: 'File upload' })
        await expect(bar).toBeVisible()
        await expect(bar).toHaveAttribute('aria-valuenow', '80')
      })

      await test.step('APP-PAGES-PROGRESS-002: shows percentage label', async () => {
        await expect(page.getByText('80%')).toBeVisible()
      })

      await test.step('APP-PAGES-PROGRESS-003: size: sm renders a thinner track than size: lg', async () => {
        await expect(page.getByRole('progressbar', { name: 'Small progress' })).toBeVisible()
        await expect(page.getByRole('progressbar', { name: 'Large progress' })).toBeVisible()

        const smallBox = await page.locator('#small-progress').boundingBox()
        const largeBox = await page.locator('#large-progress').boundingBox()
        expect(smallBox).not.toBeNull()
        expect(largeBox).not.toBeNull()
        expect(smallBox!.height).toBeLessThan(largeBox!.height)
      })

      await test.step('APP-PAGES-PROGRESS-004: the bar names its parts, the role on the track', async () => {
        const track = page.getByRole('progressbar', { name: 'File upload' })
        await expect(track).toHaveAttribute('data-slot', 'progress-track')
        await expect(track.locator('[data-slot="progress-indicator"]')).toHaveCount(1)
        const row = page.locator('[data-slot="progress"]').filter({ has: track })
        await expect(row.locator('[data-slot="progress-value"]')).toHaveText('80%')
      })

      await test.step('APP-PAGES-PROGRESS-008: a written value beside a dataSource is refused at boot', async () => {
        const twoAnswers = { ...courseProgressApp, pages: [coursePageOf({ progressValue: 40 })] }
        await expect(startServerWithSchema(twoAnswers)).rejects.toThrow(/progressValue/)
      })

      await test.step('APP-PAGES-PROGRESS-005: a bound bar counts a ratio of records and names both counts', async () => {
        await startServerWithSchema(courseProgressApp, { freshDatabase: true })
        await executeQuery([
          ...COURSE_ROWS,
          "INSERT INTO courses (id, title, slug) VALUES (3, 'Coming soon', 'coming-soon')",
        ])
        const ada = await createAuthenticatedMember(PROGRESS_ADA)
        await completeLessons(page.request, ada.user.id, [1, 2, 3])
        const grace = await createAuthenticatedMember(PROGRESS_GRACE)
        await completeLessons(page.request, grace.user.id, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10])
        await signIn(PROGRESS_ADA)
        await page.goto('/courses/data-modelling')
        const bar = page.getByRole('progressbar', { name: 'Course progress' })
        await expect(bar).toHaveAttribute('aria-valuenow', '3')
        await expect(bar).toHaveAttribute('aria-valuemax', '25')
        await expect(page.locator('[data-slot="progress-value"]')).toHaveText('3 of 25 completed')
      })

      await test.step('APP-PAGES-PROGRESS-006: another reader sees her own count', async () => {
        await signIn(PROGRESS_GRACE)
        await page.goto('/courses/data-modelling')
        await expect(page.locator('[data-slot="progress-value"]')).toHaveText('10 of 25 completed')
      })

      await test.step('APP-PAGES-PROGRESS-007: an empty denominator draws 0 of 0', async () => {
        await page.goto('/courses/coming-soon')
        await expect(page.locator('[data-slot="progress-value"]')).toHaveText('0 of 0 completed')
        await expect(page.locator('body')).not.toContainText(/NaN|Infinity/)
      })
    }
  )
})
