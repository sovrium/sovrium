/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { AppEncoded } from '@/domain/models/app'
import type { Locator, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for the separator and the spacer
 *
 * The hairline between two things is `type: separator`, the name shadcn/ui
 * gives it; its old name, `divider`, is refused at boot naming it (`-054`).
 */

/**
 * APP-PAGES-CONTENT-059 — the spacer is named `spacer` on `data-slot`, hidden
 * from assistive technology, holds nothing, and still opens space: the heading
 * after it starts below the spacer, which starts below the heading before it.
 */
async function expectSpacerAnatomy(
  page: Page,
  spacer: Locator,
  { before, after }: { readonly before: string; readonly after: string }
): Promise<void> {
  await expect(spacer).toHaveAttribute('data-slot', 'spacer')
  await expect(spacer).toHaveAttribute('aria-hidden', 'true')
  await expect(spacer).toBeEmpty()
  const above = await page.getByRole('heading', { name: before }).boundingBox()
  const gap = await spacer.boundingBox()
  const below = await page.getByRole('heading', { name: after }).boundingBox()
  expect(above !== null && gap !== null && below !== null).toBe(true)
  if (above === null || gap === null || below === null) return
  expect(gap.height).toBeGreaterThan(0)
  expect(gap.y).toBeGreaterThanOrEqual(above.y + above.height)
  expect(below.y).toBeGreaterThanOrEqual(gap.y + gap.height)
}

test.describe('US-PAGES-LAYOUT-CONTENT-BLOCKS-006: divider spacer', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-PAGES-CONTENT-021: type: separator renders a horizontal rule',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with a separator between two sections
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'docs',
            path: '/docs',
            components: [
              { type: 'text', element: 'h2', content: 'First Section' },
              { type: 'text', element: 'p', content: 'Introduction text.' },
              { type: 'separator' },
              { type: 'text', element: 'h2', content: 'Second Section' },
            ],
          },
        ],
      })

      // WHEN: user visits the page
      await page.goto('/docs')

      // THEN: a horizontal rule is rendered between sections
      await expect(page.locator('hr')).toBeVisible()
      await expect(page.getByRole('heading', { name: 'First Section' })).toBeVisible()
      await expect(page.getByRole('heading', { name: 'Second Section' })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-CONTENT-022: props.style supports solid, dashed, dotted line styles',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with dividers of different styles
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'docs',
            path: '/docs',
            components: [
              { type: 'text', element: 'p', content: 'Above solid.' },
              { type: 'separator', props: { style: 'solid' } },
              { type: 'text', element: 'p', content: 'Above dashed.' },
              { type: 'separator', props: { style: 'dashed' } },
              { type: 'text', element: 'p', content: 'Above dotted.' },
              { type: 'separator', props: { style: 'dotted' } },
            ],
          },
        ],
      })

      // WHEN: user visits the page
      await page.goto('/docs')

      // THEN: all three dividers are rendered
      const dividers = page.locator('hr')
      await expect(dividers).toHaveCount(3)
    }
  )

  test(
    'APP-PAGES-CONTENT-023: props.label renders centered text within the divider line',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with a labeled divider
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'docs',
            path: '/docs',
            components: [
              { type: 'text', element: 'p', content: 'First topic content.' },
              { type: 'separator', props: { style: 'dashed', label: 'Next Topic' } },
              { type: 'text', element: 'p', content: 'Second topic content.' },
            ],
          },
        ],
      })

      // WHEN: user visits the page
      await page.goto('/docs')

      // THEN: the divider label text is visible
      await expect(page.getByText('Next Topic')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-CONTENT-024: type: spacer renders vertical spacing with props.size (sm/md/lg/xl)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with spacer components of different sizes
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'docs',
            path: '/docs',
            components: [
              { type: 'text', element: 'h2', content: 'Section A' },
              { type: 'spacer', props: { size: 'sm' } },
              { type: 'text', element: 'h2', content: 'Section B' },
              { type: 'spacer', props: { size: 'xl' } },
              { type: 'text', element: 'h2', content: 'Section C (with extra spacing above)' },
            ],
          },
        ],
      })

      // WHEN: user visits the page
      await page.goto('/docs')

      // THEN: all sections render with spacers between them
      await expect(page.getByRole('heading', { name: 'Section A' })).toBeVisible()
      await expect(page.getByRole('heading', { name: 'Section B' })).toBeVisible()
      await expect(
        page.getByRole('heading', { name: 'Section C (with extra spacing above)' })
      ).toBeVisible()
    }
  )

  test(
    'APP-PAGES-CONTENT-056: type: divider is refused at boot, naming type: separator',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: the same two sections, the hairline between them declared under
      // the type's old name — assembled from pieces so no search and replace over this file
      // rewrites the input under test
      const retiredType = ['divi', 'der'].join('')
      const retired = {
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'docs',
            path: '/docs',
            components: [
              { type: 'text', element: 'h2', content: 'First Section' },
              { type: retiredType, props: { style: 'dashed', label: 'OR' } },
              { type: 'text', element: 'h2', content: 'Second Section' },
            ],
          },
        ],
      } as unknown as AppEncoded

      // WHEN: the app boots
      // THEN: the boot fails, and the message names `separator` and says its
      // keys carry over — renaming `type` is the whole migration
      const boot = startServerWithSchema(retired)
      await expect(boot).rejects.toThrow(
        /`divider` is now `separator`, a hairline between two things: the name shadcn\/ui gives it\./
      )
      await expect(boot).rejects.toThrow(
        /rename the `type` to `separator` and change nothing else; every key\s+carries over unchanged/
      )
    }
  )

  test(
    'APP-PAGES-CONTENT-059: a spacer is named spacer on data-slot, is hidden from assistive technology, holds nothing and still opens space between the sections around it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a pricing page whose plans and questions are held apart by a large spacer
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'pricing',
            path: '/pricing',
            components: [
              { type: 'text', element: 'h2', content: 'Plans' },
              { type: 'spacer', props: { size: 'lg', 'data-testid': 'plans-gap' } },
              { type: 'text', element: 'h2', content: 'Frequently asked questions' },
            ],
          },
        ],
      })

      // WHEN: a visitor opens the page
      await page.goto('/pricing')

      // THEN: the spacer is shadcn-named space and nothing else
      await expectSpacerAnatomy(page, page.getByTestId('plans-gap'), {
        before: 'Plans',
        after: 'Frequently asked questions',
      })
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-PAGES-CONTENT-DIVIDER-REGRESSION: user can see dividers and spacers on pages',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with dividers and spacers
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'docs',
            path: '/docs',
            components: [
              { type: 'text', element: 'h2', content: 'First Section' },
              { type: 'separator', props: { style: 'dashed', label: 'OR' } },
              { type: 'text', element: 'h2', content: 'Second Section' },
              { type: 'spacer', props: { size: 'xl' } },
              { type: 'text', element: 'h2', content: 'Third Section' },
            ],
          },
        ],
      })

      await test.step('APP-PAGES-CONTENT-021: separator renders horizontal rule', async () => {
        await page.goto('/docs')
        await expect(page.getByRole('heading', { name: 'First Section' })).toBeVisible()
      })

      await test.step('APP-PAGES-CONTENT-022: separator supports line styles', async () => {
        await expect(page.locator('hr').first()).toBeVisible()
      })

      await test.step('APP-PAGES-CONTENT-023: labeled separator shows text', async () => {
        await expect(page.getByText('OR')).toBeVisible()
      })

      await test.step('APP-PAGES-CONTENT-024: spacer renders vertical space', async () => {
        await expect(page.getByRole('heading', { name: 'Third Section' })).toBeVisible()
      })

      await test.step('APP-PAGES-CONTENT-059: the spacer is named spacer and is space and nothing else', async () => {
        await expectSpacerAnatomy(page, page.locator('[data-slot="spacer"]'), {
          before: 'Second Section',
          after: 'Third Section',
        })
      })

      {
        // ── Story: APP-PAGES-CONTENT-SEPARATOR-REGRESSION (-054, -055). It runs before -056, whose
        // boot is meant to fail.
        await test.step('APP-PAGES-CONTENT-SEPARATOR-REGRESSION: an account page splits its footer links and its sign-in choices with separators', async () => {
          await startServerWithSchema(separatorApp([signInChoices, footerLinks]), {
            freshDatabase: true,
          })
          await page.goto('/account')
        })

        await test.step('APP-PAGES-CONTENT-054: the footer separators are vertical', async () => {
          const separators = page.getByTestId('footer-links').getByRole('separator')
          await expect(separators).toHaveCount(2)
          await expect(separators.first()).toHaveAttribute('aria-orientation', 'vertical')
        })

        await test.step('APP-PAGES-CONTENT-055: the sign-in separator carries its label', async () => {
          const block = page.getByTestId('sign-in-choices')
          await expect(block.getByText('Or continue with', { exact: true })).toBeVisible()
          await expect(block.getByRole('separator')).toHaveAttribute(
            'aria-orientation',
            'horizontal'
          )
        })
      }

      await test.step('APP-PAGES-CONTENT-056: type: divider is refused at boot, naming type: separator', async () => {
        await expect(
          startServerWithSchema({
            name: 'test-app',
            pages: [
              {
                id: '1',
                name: 'docs',
                path: '/docs',
                components: [{ type: ['divi', 'der'].join('') }],
              },
            ],
          } as unknown as AppEncoded)
        ).rejects.toThrow(/`divider` is now `separator`/)
      })
    }
  )
})

// ── Separator orientation and label ───
//
// A `separator` takes `orientation` and `label` (Reference: shadcn/ui Separator; a labelled
// separator is how shadcn's FieldSeparator draws "Or continue with").

/** A one-page app built from the given components. */
const separatorApp = (components: readonly unknown[]) => ({
  name: 'test-app',
  pages: [
    {
      id: '1',
      name: 'account',
      path: '/account',
      meta: { lang: 'en-US', title: 'Account', description: 'Account page' },
      components,
    },
  ],
})

/** A row of three links split by two vertical separators. */
const footerLinks = {
  type: 'flex',
  props: { 'data-testid': 'footer-links', className: 'h-6 items-center gap-4' },
  children: [
    { type: 'link', content: 'Privacy', props: { href: '/privacy' } },
    { type: 'separator', orientation: 'vertical' },
    { type: 'link', content: 'Terms', props: { href: '/terms' } },
    { type: 'separator', orientation: 'vertical' },
    { type: 'link', content: 'Status', props: { href: '/status' } },
  ],
}

/** A sign-in block whose two ways in are split by a labelled separator. */
const signInChoices = {
  type: 'container',
  props: { 'data-testid': 'sign-in-choices' },
  children: [
    { type: 'button', label: 'Continue with your company account' },
    { type: 'separator', label: 'Or continue with' },
    { type: 'button', variant: 'outline', label: 'Email and password' },
  ],
}

test.describe('US-PAGES-LAYOUT-CONTENT-BLOCKS-006: separator orientation and label', () => {
  test(
    'APP-PAGES-CONTENT-054: orientation vertical draws a separator that runs up and down between the items of a row',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: Three footer links split by vertical separators
      await startServerWithSchema(separatorApp([footerLinks]))

      // WHEN: The page is rendered
      await page.goto('/account')
      const row = page.getByTestId('footer-links')
      const separators = row.getByRole('separator')

      // THEN: Both separators announce their orientation …
      await expect(separators).toHaveCount(2)
      for (const separator of await separators.all()) {
        await expect(separator).toHaveAttribute('aria-orientation', 'vertical')

        // … and are taller than they are wide
        const box = await separator.boundingBox()
        expect(box).not.toBeNull()
        if (!box) return
        expect(box.height).toBeGreaterThan(box.width)
      }

      // AND: The first one sits between Privacy and Terms
      const privacy = await row.getByRole('link', { name: 'Privacy' }).boundingBox()
      const first = await separators.first().boundingBox()
      const terms = await row.getByRole('link', { name: 'Terms' }).boundingBox()
      expect(privacy && first && terms).toBeTruthy()
      if (!privacy || !first || !terms) return
      expect(first.x).toBeGreaterThanOrEqual(privacy.x + privacy.width)
      expect(terms.x).toBeGreaterThanOrEqual(first.x + first.width)
    }
  )

  test(
    'APP-PAGES-CONTENT-055: label draws its text between two rules of a horizontal separator',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: A sign-in block whose two ways in are split by "Or continue with"
      await startServerWithSchema(separatorApp([signInChoices]))

      // WHEN: The page is rendered
      await page.goto('/account')
      const block = page.getByTestId('sign-in-choices')

      // THEN: The label is drawn between the two buttons …
      const label = block.getByText('Or continue with', { exact: true })
      await expect(label).toBeVisible()
      const above = await block.getByRole('button', { name: /company account/ }).boundingBox()
      const labelBox = await label.boundingBox()
      const below = await block.getByRole('button', { name: 'Email and password' }).boundingBox()
      expect(above && labelBox && below).toBeTruthy()
      if (!above || !labelBox || !below) return
      expect(labelBox.y).toBeGreaterThanOrEqual(above.y + above.height)
      expect(below.y).toBeGreaterThanOrEqual(labelBox.y + labelBox.height)

      // … and the separator holding it stays horizontal and wider than its label
      const separator = block.getByRole('separator')
      await expect(separator).toHaveAttribute('aria-orientation', 'horizontal')
      const rule = await separator.boundingBox()
      expect(rule).not.toBeNull()
      if (!rule) return
      expect(rule.width).toBeGreaterThan(labelBox.width)
    }
  )
})
