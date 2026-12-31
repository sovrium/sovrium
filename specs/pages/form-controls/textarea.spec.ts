/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Textarea Component
 *
 */

test.describe('US-PAGES-FORM-CONTROLS-005: Textarea Component', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-PAGES-TEXTAREA-001: type: textarea renders a multi-line text input',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with a textarea component
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'feedback',
            path: '/feedback',
            components: [
              {
                type: 'textarea',
                props: {
                  id: 'comments',
                  label: 'Your feedback',
                  placeholder: 'Tell us what you think...',
                },
                rows: 5,
              },
            ],
          },
        ],
      })

      // WHEN: user navigates to the page
      await page.goto('/feedback')

      // THEN: the textarea is visible with the correct placeholder
      const textarea = page.getByRole('textbox', { name: 'Your feedback' })
      await expect(textarea).toBeVisible()
      await expect(textarea).toHaveAttribute('placeholder', 'Tell us what you think...')
    }
  )

  test(
    'APP-PAGES-TEXTAREA-002: rows property sets the visible number of text lines',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a textarea with rows: 8
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'feedback',
            path: '/feedback',
            components: [
              {
                type: 'textarea',
                props: { id: 'description', label: 'Description' },
                rows: 8,
              },
            ],
          },
        ],
      })

      // WHEN: user navigates to the page
      await page.goto('/feedback')

      // THEN: the textarea has rows="8" attribute
      await expect(page.getByRole('textbox', { name: 'Description' })).toHaveAttribute('rows', '8')
    }
  )

  test(
    'APP-PAGES-TEXTAREA-003: maxLength prevents input beyond character limit',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a textarea with maxLength: 100
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'feedback',
            path: '/feedback',
            components: [
              {
                type: 'textarea',
                props: { id: 'short-note', label: 'Short note' },
                maxLength: 100,
                rows: 3,
              },
            ],
          },
        ],
      })

      // WHEN: user navigates and types content
      await page.goto('/feedback')
      const textarea = page.getByRole('textbox', { name: 'Short note' })

      // THEN: the textarea has maxlength attribute
      await expect(textarea).toHaveAttribute('maxlength', '100')

      // WHEN: user types a long string
      await textarea.fill('A'.repeat(120))

      // THEN: the textarea content is truncated to 100 characters
      const value = await textarea.inputValue()
      expect(value.length).toBeLessThanOrEqual(100)
    }
  )

  test(
    'APP-PAGES-TEXTAREA-004: autoResize: true expands the textarea height as content grows',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a textarea with autoResize enabled
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'feedback',
            path: '/feedback',
            components: [
              {
                type: 'textarea',
                props: { id: 'auto-grow', label: 'Notes' },
                autoResize: true,
                rows: 2,
              },
            ],
          },
        ],
      })
      await page.goto('/feedback')
      const textarea = page.getByRole('textbox', { name: 'Notes' })
      const initialHeight = await textarea.evaluate((el) => el.getBoundingClientRect().height)

      // WHEN: user types multiple lines of content
      await textarea.fill('Line 1\nLine 2\nLine 3\nLine 4\nLine 5\nLine 6\nLine 7\nLine 8')

      // THEN: the textarea height increases to fit the content
      const expandedHeight = await textarea.evaluate((el) => el.getBoundingClientRect().height)
      expect(expandedHeight).toBeGreaterThan(initialHeight)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-PAGES-TEXTAREA-REGRESSION: user can interact with textarea features',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'feedback',
            path: '/feedback',
            components: [
              {
                type: 'textarea',
                props: { id: 'comments', label: 'Feedback', placeholder: 'Type here...' },
                rows: 5,
                maxLength: 200,
                autoResize: true,
              },
            ],
          },
        ],
      })
      await page.goto('/feedback')

      await test.step('APP-PAGES-TEXTAREA-001: renders multi-line text input', async () => {
        await expect(page.getByRole('textbox', { name: 'Feedback' })).toBeVisible()
        await expect(page.getByRole('textbox', { name: 'Feedback' })).toHaveAttribute(
          'placeholder',
          'Type here...'
        )
      })

      await test.step('APP-PAGES-TEXTAREA-002: rows sets visible lines', async () => {
        await expect(page.getByRole('textbox', { name: 'Feedback' })).toHaveAttribute('rows', '5')
      })

      await test.step('APP-PAGES-TEXTAREA-003: maxLength limits input', async () => {
        await expect(page.getByRole('textbox', { name: 'Feedback' })).toHaveAttribute(
          'maxlength',
          '200'
        )
      })

      await test.step('APP-PAGES-TEXTAREA-004: auto-resize expands with content', async () => {
        const textarea = page.getByRole('textbox', { name: 'Feedback' })
        const initialHeight = await textarea.evaluate((el) => el.getBoundingClientRect().height)
        await textarea.fill('Line\n'.repeat(15))
        const expandedHeight = await textarea.evaluate((el) => el.getBoundingClientRect().height)
        expect(expandedHeight).toBeGreaterThan(initialHeight)
      })
    }
  )
})
