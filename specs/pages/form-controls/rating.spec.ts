/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { expectTokenBound, expectTokenNotBound } from '@/specs/fixtures/token-contract'
import type { Locator, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for the `rating` component
 *
 * User Story: US-PAGES-FORM-CONTROLS-RATING
 * Source: src/domain/models/app/pages/components/component-types/form-controls/rating.ts
 *
 * Supplier reviews: each review rates a supplier from 1 to 5. The stars are
 * read through their accessible name ("4 of 5"), which is what a screen reader
 * hears and the one string that cannot be satisfied by decoration alone; a
 * write is read back through the records API, never through the DOM that just
 * drew it.
 */

const REVIEWS_SEED = [
  "INSERT INTO reviews (id, supplier, score, published) VALUES (100, 'Papeterie Morel', 4, true)",
  "INSERT INTO reviews (id, supplier, score, published) VALUES (101, 'Encres Duval', 2, false)",
]

const reviewsApp = (components: readonly Record<string, unknown>[]) => ({
  name: 'supplier-reviews',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'reviews',
      fields: [
        { id: 1, name: 'supplier', type: 'single-line-text' as const },
        { id: 2, name: 'score', type: 'rating' as const, max: 5 },
        { id: 3, name: 'published', type: 'checkbox' as const },
      ],
      permissions: { read: 'all' as const, update: 'authenticated' as const },
      views: [
        {
          id: 'published-reviews',
          name: 'Published',
          filters: { field: 'published', operator: 'equals', value: true },
          // Public, so a signed-out reader may list it: a view's records otherwise
          // answer only a signed-in caller. A public view serves only the columns it lists
          fields: ['supplier', 'score'],
          permissions: { public: true as const },
        },
      ],
    },
  ],
  pages: [
    {
      name: 'reviews',
      path: '/reviews',
      meta: { lang: 'en-GB', title: 'Reviews', description: 'Supplier reviews' },
      components,
    },
    {
      name: 'rate',
      path: '/reviews/:id/rate',
      meta: { lang: 'en-GB', title: 'Rate', description: 'Rate one supplier' },
      components: [
        {
          type: 'form',
          dataSource: { table: 'reviews', mode: 'single' as const, param: 'id' },
          action: {
            type: 'crud',
            operation: 'update',
            table: 'reviews',
            submitLabel: 'Save rating',
          },
          children: [{ type: 'rating', field: 'score', props: { 'aria-label': 'Score' } }],
        },
      ],
    },
  ],
})

/** A container repeated once per review, each drawing its supplier and its stars read-only. */
const reviewList = (dataSource: Record<string, unknown>) => ({
  type: 'container',
  dataSource,
  children: [
    { type: 'record-field', props: { field: 'supplier' } },
    { type: 'rating', field: 'score', readOnly: true },
  ],
})

/** A grid of reviews read through a view, whose score column draws its stars. */
const reviewGrid = (view: string) => ({
  type: 'table',
  dataSource: { table: 'reviews', view },
  columns: [
    { field: 'supplier', label: 'Supplier' },
    { field: 'score', label: 'Score' },
  ],
})

/** The same review's stars drawn small, undeclared, medium and large. */
const sized = (testid: string, size?: string) => ({
  type: 'rating',
  field: 'score',
  readOnly: true,
  ...(size === undefined ? {} : { size }),
  props: { 'data-testid': testid },
})

const sizedStars = {
  type: 'container',
  dataSource: { table: 'reviews' },
  children: [
    sized('stars-sm', 'sm'),
    sized('stars-default'),
    sized('stars-md', 'md'),
    sized('stars-lg', 'lg'),
  ],
}

/**
 * The rendered width of a row of stars, in pixels — what a reader sees grow
 * with the size step, read from layout rather than from a computed style.
 */
const glyphSize = async (page: Page, testid: string): Promise<number> => {
  const box = await page.getByTestId(testid).first().boundingBox()
  expect(box, `the ${testid} row of stars is not laid out`).not.toBeNull()
  return box!.width
}

/** A supplier's average (a decimal) read as stars, and a rating input that also declares allowHalf. */
const supplierScoresApp = {
  name: 'supplier-scores',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'suppliers',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const },
        { id: 2, name: 'average_score', type: 'decimal' as const },
        { id: 3, name: 'my_score', type: 'rating' as const, max: 5 },
      ],
      permissions: { read: 'all' as const, update: 'authenticated' as const },
    },
  ],
  pages: [
    {
      name: 'scores',
      path: '/scores',
      meta: { lang: 'en-GB', title: 'Scores', description: 'Supplier scores' },
      components: [
        {
          type: 'container',
          dataSource: { table: 'suppliers' },
          children: [
            {
              type: 'rating',
              field: 'average_score',
              readOnly: true,
              allowHalf: true,
              props: { 'data-testid': 'average-halves' },
            },
            {
              type: 'rating',
              field: 'average_score',
              readOnly: true,
              props: { 'data-testid': 'average-whole' },
            },
          ],
        },
      ],
    },
    {
      name: 'rate-supplier',
      path: '/scores/:id/rate',
      meta: { lang: 'en-GB', title: 'Rate', description: 'Rate a supplier' },
      components: [
        {
          type: 'form',
          dataSource: { table: 'suppliers', mode: 'single' as const, param: 'id' },
          action: {
            type: 'crud',
            operation: 'update',
            table: 'suppliers',
            submitLabel: 'Save score',
          },
          children: [
            {
              type: 'rating',
              field: 'my_score',
              readOnly: false,
              allowHalf: true,
              props: { 'aria-label': 'My score' },
            },
          ],
        },
      ],
    },
  ],
} as const

/** An earned star is drawn in the primary colour. */
const PRIMARY_TOKENS = ['--color-primary', '--primary'] as const

/** The `data-state` of every star of a rating, in order. */
const starStates = async (page: Page, testid: string): Promise<readonly (string | null)[]> =>
  page
    .getByTestId(testid)
    .locator('[data-slot="rating-item"]')
    .evaluateAll((stars) => stars.map((star) => star.getAttribute('data-state')))

const SUPPLIER_SEED =
  "INSERT INTO suppliers (id, name, average_score, my_score) VALUES (100, 'Papeterie Morel', 3.6, 3)"

/**
 * The reviews app with one more page: a page bound to one review, drawing its
 * score as an input OUTSIDE any form — the server-drawn radios, not the form
 * island's own scale — beside the list of reviews read-only.
 */
const starsApp = (() => {
  const base = reviewsApp([reviewList({ table: 'reviews' })])
  return {
    ...base,
    pages: [
      ...base.pages,
      {
        name: 'stars',
        path: '/reviews/:id/stars',
        meta: { lang: 'en-GB', title: 'Stars', description: 'One review, rated' },
        components: [
          {
            type: 'container',
            dataSource: { table: 'reviews', mode: 'single' as const, param: 'id' },
            children: [
              { type: 'record-field', props: { field: 'supplier' } },
              {
                type: 'rating',
                field: 'score',
                readOnly: false,
                props: { 'aria-label': 'Score' },
              },
            ],
          },
        ],
      },
    ],
  }
})()

/**
 * Asserts which stars of a rating a reader SEES earned: the first `earned`
 * stars paint the primary colour as their fill and their outline, the rest
 * paint it as neither.
 *
 * Read off the drawn star, never off `data-state`: on the server-drawn input the
 * paint follows the checked radio by CSS, so the attribute the server wrote is
 * not what changes when the reader picks — the picture is.
 */
const expectEarned = async (stars: Locator, earned: number): Promise<void> => {
  await expect(stars).toHaveCount(5)
  for (let rank = 1; rank <= 5; rank += 1) {
    const star = stars.nth(rank - 1).locator('svg.lucide-star')
    const message = `star ${rank} of 5 should look ${rank <= earned ? 'earned' : 'unearned'}`
    if (rank <= earned) {
      await expectTokenBound(star, 'fill', PRIMARY_TOKENS, { message })
      await expectTokenBound(star, 'color', PRIMARY_TOKENS, { message })
    } else {
      await expectTokenNotBound(star, 'fill', PRIMARY_TOKENS, { message })
      await expectTokenNotBound(star, 'color', PRIMARY_TOKENS, { message })
    }
  }
}

test.describe('US-PAGES-FORM-CONTROLS-RATING: Rating', () => {
  test(
    'APP-PAGES-RATING-001: should draw a record’s rating read-only, named by its value out of the maximum',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // GIVEN: two reviews listed from the table
      await startServerWithSchema(reviewsApp([reviewList({ table: 'reviews' })]))
      for (const statement of REVIEWS_SEED) await executeQuery(statement)

      // WHEN: the page loads
      await page.goto('/reviews')

      // THEN: each review draws its stars, named "4 of 5" and "2 of 5", and not editable
      await expect(page.getByRole('img', { name: '4 of 5' })).toBeVisible()
      await expect(page.getByRole('img', { name: '2 of 5' })).toBeVisible()
      await expect(page.getByRole('radiogroup')).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-RATING-002: should draw only the ratings of the records a view keeps',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // GIVEN: a signed-out reader on the grid bound to the public view of published reviews
      await startServerWithSchema(reviewsApp([reviewGrid('published-reviews')]))
      for (const statement of REVIEWS_SEED) await executeQuery(statement)

      // WHEN: the page loads
      await page.goto('/reviews')

      // THEN: only the published four-star review is drawn
      await expect(page.getByRole('img', { name: '4 of 5' })).toBeVisible()
      await expect(page.getByRole('img', { name: '2 of 5' })).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-RATING-003: should submit the star picked in a form as a whole number the record keeps',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, createAuthenticatedUser, page }) => {
      // GIVEN: a signed-in reader on the rating form of the Morel review, rated 4. A form bound to
      // a table draws a `rating` column as stars, so this pins the write contract the `rating`
      // component keeps too
      await startServerWithSchema(reviewsApp([]))
      for (const statement of REVIEWS_SEED) await executeQuery(statement)
      await createAuthenticatedUser({ email: 'claire@morel.example', name: 'Claire Morel' })
      await page.goto('/reviews/100/rate')

      // THEN: the current rating is picked
      await expect(page.getByRole('radio', { name: '4 of 5' })).toBeChecked()

      // WHEN: she picks the third star and saves
      await page.getByRole('radio', { name: '3 of 5' }).check()
      await page.getByRole('button', { name: 'Save rating' }).click()

      // THEN: the stored record holds 3
      await expect
        .poll(async () => {
          const response = await page.request.get('/api/tables/reviews/records/100')
          return ((await response.json()) as { fields: { score?: number } }).fields.score
        })
        .toBe(3)
    }
  )

  test(
    'APP-PAGES-RATING-004: should move the selected star with the arrow keys inside its radio group',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, createAuthenticatedUser, page }) => {
      // GIVEN: the rating input on the Duval review, rated 2
      await startServerWithSchema(reviewsApp([]))
      for (const statement of REVIEWS_SEED) await executeQuery(statement)
      await createAuthenticatedUser({ email: 'claire@morel.example', name: 'Claire Morel' })
      await page.goto('/reviews/101/rate')
      await page.getByRole('radio', { name: '2 of 5' }).focus()

      // WHEN: the reader presses the right arrow twice
      await page.keyboard.press('ArrowRight')
      await page.keyboard.press('ArrowRight')

      // THEN: four stars are picked and the group is named for the field
      await expect(page.getByRole('radiogroup', { name: 'Score' })).toBeVisible()
      await expect(page.getByRole('radio', { name: '4 of 5' })).toBeChecked()
    }
  )

  test(
    'APP-PAGES-RATING-005: should draw the stars at the size each rating declares, medium when it declares none',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // GIVEN: the Morel review drawn four times — small, undeclared, medium and large
      await startServerWithSchema(reviewsApp([sizedStars]))
      await executeQuery(REVIEWS_SEED[0]!)

      // WHEN: the page loads and each row of stars is measured
      await page.goto('/reviews')
      const small = await glyphSize(page, 'stars-sm')
      const undeclared = await glyphSize(page, 'stars-default')
      const medium = await glyphSize(page, 'stars-md')
      const large = await glyphSize(page, 'stars-lg')

      // THEN: every row reads the same value
      await expect(page.getByTestId('stars-lg').first()).toHaveAccessibleName('4 of 5')

      // AND: small is smaller than medium, large is larger, and no size means medium
      expect(small).toBeLessThan(medium)
      expect(large).toBeGreaterThan(medium)
      expect(undeclared).toBe(medium)
    }
  )

  test(
    'APP-PAGES-RATING-006: should round an average to the nearest half star only on a read-only rating that allows halves',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, createAuthenticatedUser, page }) => {
      // GIVEN: a supplier whose average score is 3.6, drawn read-only with and
      // without halves, and a rating input that also declares allowHalf
      await startServerWithSchema(supplierScoresApp)
      await executeQuery(SUPPLIER_SEED)

      // WHEN: the scores page loads
      await page.goto('/scores')

      // THEN: the rating allowing halves reads 3.5, the other rounds to 4
      await expect(page.getByTestId('average-halves')).toHaveAccessibleName('3.5 of 5')
      await expect(page.getByTestId('average-whole')).toHaveAccessibleName('4 of 5')

      // WHEN: a signed-in reader opens the input that also declares allowHalf
      await createAuthenticatedUser({ email: 'claire@morel.example', name: 'Claire Morel' })
      await page.goto('/scores/100/rate')

      // THEN: it offers whole stars only — allowHalf is inert on an input
      const group = page.getByRole('radiogroup', { name: 'My score' })
      await expect(group.getByRole('radio')).toHaveCount(5)
      await expect(group.getByRole('radio', { name: '3 of 5' })).toBeChecked()
      await expect(group.getByRole('radio', { name: /\.5 of/ })).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-RATING-007: should name the rating and its stars as parts, each star on, off or half, an earned star primary and an unearned one muted',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, createAuthenticatedUser, page }) => {
      // GIVEN: a supplier averaging 3.6, drawn read-only with halves, and its rating input rated 3
      await startServerWithSchema(supplierScoresApp)
      await executeQuery(SUPPLIER_SEED)

      // WHEN: the scores page loads
      await page.goto('/scores')

      // THEN: the reading keeps its image role and names its row and its five stars as parts
      const reading = page.getByTestId('average-halves')
      await expect(reading).toHaveAccessibleName('3.5 of 5')
      await expect(reading).toHaveAttribute('role', 'img')
      await expect(reading).toHaveAttribute('data-slot', 'rating')
      await expect(reading.locator('[data-slot="rating-item"]')).toHaveCount(5)

      // AND: each star states whether it is earned — three on, one half, one off
      expect(await starStates(page, 'average-halves')).toEqual(['on', 'on', 'on', 'half', 'off'])
      expect(await starStates(page, 'average-whole')).toEqual(['on', 'on', 'on', 'on', 'off'])

      // AND: an earned star paints the primary colour and an unearned one does not
      const stars = reading.locator('[data-slot="rating-item"]')
      await expectTokenBound(stars.nth(0), 'color', PRIMARY_TOKENS)
      await expectTokenNotBound(stars.nth(4), 'color', PRIMARY_TOKENS)

      // WHEN: a signed-in reader opens the rating input
      await createAuthenticatedUser({ email: 'claire@morel.example', name: 'Claire Morel' })
      await page.goto('/scores/100/rate')

      // THEN: the input keeps its radio group and names each rank as a star of the rating
      const group = page.getByRole('radiogroup', { name: 'My score' })
      await expect(group).toHaveAttribute('data-slot', 'rating')
      const ranks = group.locator('[data-slot="rating-item"]')
      await expect(ranks).toHaveCount(5)
      for (let rank = 1; rank <= 5; rank += 1) {
        await expect(ranks.nth(rank - 1).getByRole('radio', { name: `${rank} of 5` })).toHaveCount(
          1
        )
      }

      // AND: the three stars up to the stored score are on, the rest off
      await expect(ranks.nth(2)).toHaveAttribute('data-state', 'on')
      await expect(ranks.nth(3)).toHaveAttribute('data-state', 'off')
    }
  )

  test(
    'APP-PAGES-RATING-008: should draw every star as a star icon and repaint a rating input outside a form as the reader picks',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // GIVEN: a page bound to the Duval review, rated 2, drawing its score as
      // an input that sits in no form
      await startServerWithSchema(starsApp)
      for (const statement of REVIEWS_SEED) await executeQuery(statement)

      // WHEN: the page loads
      await page.goto('/reviews/101/stars')
      const group = page.getByRole('radiogroup', { name: 'Score' })
      const stars = group.locator('[data-slot="rating-item"]')

      // THEN: each of the five ranks draws a star icon, not a text character
      await expect(group.getByRole('radio', { name: '2 of 5' })).toBeChecked()
      for (let rank = 1; rank <= 5; rank += 1) {
        await expect(stars.nth(rank - 1).locator('svg.lucide-star')).toHaveCount(1)
      }
      await expect(group).not.toContainText(/[★☆]/)

      // AND: the two stars of the stored score look earned, the other three do not
      await expectEarned(stars, 2)

      // WHEN: the reader clicks the fourth star
      await group.getByRole('radio', { name: '4 of 5' }).click()

      // THEN: the first four stars look earned and the fifth does not
      await expect(group.getByRole('radio', { name: '4 of 5' })).toBeChecked()
      await expectEarned(stars, 4)

      // WHEN: the reader presses the left arrow
      await page.keyboard.press('ArrowLeft')

      // THEN: the pick moves to three and three stars look earned
      await expect(group.getByRole('radio', { name: '3 of 5' })).toBeChecked()
      await expectEarned(stars, 3)

      // AND: a read-only rating draws star icons too — the Morel review on the list reads four of them
      await page.goto('/reviews')
      const reading = page.getByRole('img', { name: '4 of 5' })
      await expect(reading.locator('[data-slot="rating-item"] svg.lucide-star')).toHaveCount(5)
      await expect(reading).not.toContainText(/[★☆]/)
    }
  )

  test(
    'APP-PAGES-RATING-REGRESSION: a reader rates a supplier and sees the ratings read back on the list',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, createAuthenticatedUser, page }) => {
      await test.step('APP-PAGES-RATING-001: ratings read-only, once per review', async () => {
        await startServerWithSchema(reviewsApp([reviewList({ table: 'reviews' })]))
        for (const statement of REVIEWS_SEED) await executeQuery(statement)
        await createAuthenticatedUser({ email: 'claire@morel.example', name: 'Claire Morel' })
        await page.goto('/reviews')
        await expect(page.getByRole('img', { name: '4 of 5' })).toBeVisible()
      })

      await test.step('APP-PAGES-RATING-004: arrow keys move the pick', async () => {
        await page.goto('/reviews/101/rate')
        await page.getByRole('radio', { name: '2 of 5' }).focus()
        await page.keyboard.press('ArrowRight')
        await expect(page.getByRole('radio', { name: '3 of 5' })).toBeChecked()
      })

      await test.step('APP-PAGES-RATING-003: the pick is stored as a whole number', async () => {
        // The save is answered before the reader leaves: a document load started
        // while the write is in flight can cancel it
        // (APP-PAGES-WRITE-REFRESH-FORMS-015, DEC-1667 amendment 2, point 4)
        const saved = page.waitForResponse(
          (r) =>
            r.request().method() !== 'GET' &&
            /^\/api\/tables\/reviews\/records\/101(\/update)?$/.test(new URL(r.url()).pathname)
        )
        await page.getByRole('button', { name: 'Save rating' }).click()
        expect((await saved).status()).toBeLessThan(400)
        await page.goto('/reviews')
        await expect(page.getByRole('img', { name: '3 of 5' })).toBeVisible()
      })

      await test.step('APP-PAGES-RATING-002: a view narrows the ratings', async () => {
        // The restarted server keeps the database: Morel is still published at 4, and
        // Duval, unpublished, now holds the 3 picked above. Claire is still signed in and
        // may update, so the grid draws its one kept rating as an editable radio group
        await startServerWithSchema(reviewsApp([reviewGrid('published-reviews')]))
        await page.goto('/reviews')
        await expect(page.getByRole('radio', { name: '4 of 5' })).toBeChecked()
        await expect(page.getByRole('radiogroup')).toHaveCount(1)
      })

      await test.step('APP-PAGES-RATING-005: each declared size draws its own star size', async () => {
        await startServerWithSchema(reviewsApp([sizedStars]), { freshDatabase: true })
        await executeQuery(REVIEWS_SEED[0]!)
        await page.goto('/reviews')
        const medium = await glyphSize(page, 'stars-md')
        expect(await glyphSize(page, 'stars-sm')).toBeLessThan(medium)
        expect(await glyphSize(page, 'stars-lg')).toBeGreaterThan(medium)
        expect(await glyphSize(page, 'stars-default')).toBe(medium)
      })

      await test.step('APP-PAGES-RATING-006: halves round a read-only average and leave an input whole', async () => {
        await startServerWithSchema(supplierScoresApp, { freshDatabase: true })
        await executeQuery(SUPPLIER_SEED)
        await page.goto('/scores')
        await expect(page.getByTestId('average-halves')).toHaveAccessibleName('3.5 of 5')
        await expect(page.getByTestId('average-whole')).toHaveAccessibleName('4 of 5')
        await createAuthenticatedUser({ email: 'ines@morel.example', name: 'Inès Morel' })
        await page.goto('/scores/100/rate')
        await expect(
          page.getByRole('radiogroup', { name: 'My score' }).getByRole('radio')
        ).toHaveCount(5)
      })

      await test.step('APP-PAGES-RATING-007: the rating and its stars are named parts, earned stars primary', async () => {
        await expect(
          page.getByRole('radiogroup', { name: 'My score' }).locator('[data-slot="rating-item"]')
        ).toHaveCount(5)
        await page.goto('/scores')
        expect(await starStates(page, 'average-halves')).toEqual(['on', 'on', 'on', 'half', 'off'])
        const stars = page.getByTestId('average-halves').locator('[data-slot="rating-item"]')
        await expectTokenBound(stars.nth(0), 'color', PRIMARY_TOKENS)
        await expectTokenNotBound(stars.nth(4), 'color', PRIMARY_TOKENS)
      })

      await test.step('APP-PAGES-RATING-008: star icons, repainted as the reader picks outside a form', async () => {
        await startServerWithSchema(starsApp, { freshDatabase: true })
        for (const statement of REVIEWS_SEED) await executeQuery(statement)
        await page.goto('/reviews/101/stars')
        const group = page.getByRole('radiogroup', { name: 'Score' })
        const stars = group.locator('[data-slot="rating-item"]')
        await expectEarned(stars, 2)
        await group.getByRole('radio', { name: '4 of 5' }).click()
        await expectEarned(stars, 4)
        await page.keyboard.press('ArrowLeft')
        await expectEarned(stars, 3)
        await page.goto('/reviews')
        await expect(
          page.getByRole('img', { name: '4 of 5' }).locator('svg.lucide-star')
        ).toHaveCount(5)
      })
    }
  )
})
