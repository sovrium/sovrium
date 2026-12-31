/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { Locator, Page } from '@playwright/test'

/**
 * E2E Tests for the console's Glossary register (`/_admin/glossary`)
 *
 * Source: docs/user-stories/as-business-admin/admin/console/dashboard/glossary-register.md
 * US: US-ADMIN-CONSOLE-DASHBOARD-GLOSSARY-REGISTER
 * Platform half: specs/admin/glossary/catalog.spec.ts (`GET /api/admin/glossary`)
 *
 * Thin by design: the platform spec owns the read, its counts and its 404s. This
 * file proves only what the console's configuration means: the page exists in
 * the shell, lists the words in the owner's terms, and offers no way to edit one.
 */

const ADMIN = { email: 'admin@example.com', password: 'AdminPass123!', name: 'Glossary Admin' }

/** Atelier Lune's clients and bookings, with the words the owner taught the app. */
const studioApp = {
  name: 'atelier-lune',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'clients',
      label: 'Client',
      labelPlural: 'Clients',
      fields: [{ id: 1, name: 'company', label: 'Company', type: 'single-line-text' }],
    },
    {
      id: 2,
      name: 'bookings',
      label: 'Booking',
      labelPlural: 'Bookings',
      fields: [{ id: 1, name: 'title', label: 'Title', type: 'single-line-text' }],
    },
  ],
  glossary: [
    {
      term: 'Customer',
      meaning: 'Someone who has bought from us at least once',
      table: 'clients',
      avoid: ['client'],
    },
    { term: 'Job', meaning: 'A booking of three hours or more', table: 'bookings', avoid: ['gig'] },
  ],
} as const

/** The register's body rows. */
const registerRows = (page: Page): Locator => page.locator('tbody tr')

test.describe('US-ADMIN-CONSOLE-DASHBOARD-GLOSSARY-REGISTER: the Glossary console surface', () => {
  test(
    'ADMIN-DASHBOARD-GLOSSARY-001: the register lists each word with its meaning and what it stands for, in the order the owner taught them',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page }) => {
      // GIVEN: an operator on the studio's app, whose glossary holds two words
      await startServerWithSchema(studioApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the Glossary surface is opened
      await page.goto('/_admin/glossary')

      // THEN: the page names itself once
      await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1)
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Glossary')

      // AND: one row per word, in the order the owner taught them
      await expect(registerRows(page)).toHaveCount(2)
      await expect(registerRows(page).nth(0)).toContainText('Customer')
      await expect(registerRows(page).nth(1)).toContainText('Job')
      // AND: each row says what the word means and what it stands for, in the app's labels
      await expect(registerRows(page).nth(0)).toContainText(
        'Someone who has bought from us at least once'
      )
      await expect(registerRows(page).nth(0)).toContainText('Clients')
      await expect(registerRows(page).nth(1)).toContainText('Bookings')
      // AND: the words the business avoids are shown beside the word
      await expect(registerRows(page).nth(0)).toContainText('client')
    }
  )

  test(
    'ADMIN-DASHBOARD-GLOSSARY-002: the register offers no way to add, edit or delete a word',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page }) => {
      // GIVEN: an operator on the studio's app, whose glossary holds two words
      await startServerWithSchema(studioApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the Glossary surface is opened
      await page.goto('/_admin/glossary')

      // THEN: the words are there (positive control: the absence below is about a
      //       drawn register, not an empty page)
      await expect(registerRows(page)).toHaveCount(2)

      // AND: no control on the page adds, edits or deletes a word
      const main = page.getByRole('main')
      await expect(main.getByRole('button', { name: /add|new|edit|delete|remove/i })).toHaveCount(0)
      await expect(main.getByRole('link', { name: /add|new|edit|delete|remove/i })).toHaveCount(0)
      await expect(main.getByRole('textbox', { name: /word|term|meaning/i })).toHaveCount(0)
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ONE test walking the criteria as steps.
  // ============================================================================

  test(
    'ADMIN-DASHBOARD-GLOSSARY-REGRESSION: an operator reads the words the app was taught, and cannot edit one',
    { tag: ['@regression', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page }) => {
      await startServerWithSchema(studioApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin/glossary')

      await test.step('ADMIN-DASHBOARD-GLOSSARY-001: each word, its meaning, what it stands for', async () => {
        await expect(page.getByRole('heading', { level: 1 })).toHaveText('Glossary')
        await expect(registerRows(page)).toHaveCount(2)
        await expect(registerRows(page).nth(0)).toContainText('Customer')
        await expect(registerRows(page).nth(0)).toContainText('Clients')
        await expect(registerRows(page).nth(1)).toContainText('Bookings')
      })

      await test.step('ADMIN-DASHBOARD-GLOSSARY-002: no control adds, edits or deletes a word', async () => {
        const main = page.getByRole('main')
        await expect(main.getByRole('button', { name: /add|new|edit|delete|remove/i })).toHaveCount(
          0
        )
        await expect(main.getByRole('link', { name: /add|new|edit|delete|remove/i })).toHaveCount(0)
      })
    }
  )
})
