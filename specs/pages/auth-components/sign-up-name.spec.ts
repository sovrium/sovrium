/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for the name on a sign-up form
 *
 * Source: docs/user-stories/as-developer/pages/auth-components/sign-up-name.md
 * User Story: US-PAGES-AUTH-COMPONENTS-SIGN-UP-NAME
 *
 * A sign-up form's `fields` accepts an entry named `name`, and the form draws it and sends it as
 * the account's name; the account is not named after the local part of the email address.
 *
 * A sub-story of US-PAGES-AUTH-COMPONENTS, which holds 50 criteria.
 */

/** A French association's sign-up page that asks for the name first, and a home page greeting by it. */
const associationApp = {
  name: 'association-les-tilleuls',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  pages: [
    {
      name: 'join',
      path: '/inscription',
      meta: { lang: 'fr-FR', title: 'Inscription', description: 'Rejoindre l’association' },
      components: [
        {
          type: 'form' as const,
          props: { id: 'signup-form' },
          action: {
            type: 'auth' as const,
            method: 'signup' as const,
            strategy: 'email' as const,
            submitLabel: 'Créer mon compte',
            fields: [
              { name: 'name', label: 'Prénom et nom' },
              { name: 'email', label: 'Adresse email' },
              { name: 'password', label: 'Mot de passe' },
            ],
            onSuccess: { navigate: '/' },
          },
        },
      ],
    },
    {
      name: 'home',
      path: '/',
      meta: { lang: 'fr-FR', title: 'Accueil', description: 'Accueil des membres' },
      components: [
        { type: 'text' as const, element: 'p' as const, content: 'Bonjour $session.name' },
      ],
    },
  ],
}

const MEMBER = {
  name: 'Ada Lovelace',
  email: 'ada@les-tilleuls.example',
  password: 'Tilleuls-Ada-2026',
}

/** Fill the three entries of the sign-up form, `name` in the name entry, and submit it. */
async function submitSignUp(page: Page, name: string): Promise<void> {
  const form = page.locator('#signup-form')
  await form.getByLabel('Prénom et nom').fill(name)
  await form.getByLabel('Adresse email').fill(MEMBER.email)
  await form.getByLabel('Mot de passe').fill(MEMBER.password)
  await form.getByRole('button', { name: 'Créer mon compte' }).click()
}

test.describe('US-PAGES-AUTH-COMPONENTS-SIGN-UP-NAME: The name on a sign-up form', () => {
  test(
    'APP-PAGES-AUTH-045: a sign-up form whose fields list name draws a labelled name input first, and the account it creates carries the typed name',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a sign-up page whose fields list the name first
      await startServerWithSchema(associationApp)

      // WHEN: a visitor opens the sign-up page
      await page.goto('/inscription')

      // THEN: the form draws a text input labelled « Prénom et nom », first,
      // with the browser hint for a person's name
      const form = page.locator('#signup-form')
      const nameInput = form.getByLabel('Prénom et nom')
      await expect(nameInput).toBeVisible()
      await expect(nameInput).toHaveAttribute('type', 'text')
      await expect(nameInput).toHaveAttribute('autocomplete', 'name')
      await expect(form.locator('input:visible').first()).toHaveAttribute('autocomplete', 'name')

      // WHEN: she signs up with her name
      await submitSignUp(page, MEMBER.name)

      // THEN: the home page greets her by the name she typed, not the email prefix
      await expect(page).toHaveURL(/\/$/)
      await expect(page.getByText('Bonjour Ada Lovelace')).toBeVisible()

      // AND: the account is stored under that name
      const stored = await executeQuery('SELECT name FROM auth."user" WHERE email = $1', [
        MEMBER.email,
      ])
      expect(stored.rows[0]?.name).toBe(MEMBER.name)
    }
  )

  test(
    'APP-PAGES-AUTH-046: a sign-up form that asks for the name refuses an empty one in the page language and creates no account',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the French sign-up page that asks for the name
      await startServerWithSchema(associationApp)
      await page.goto('/inscription')

      // WHEN: a visitor submits it with the email and password but no name
      await submitSignUp(page, '')

      // THEN: the form says, in French, that the name is required
      await expect(page.locator('#signup-form')).toContainText(
        'Le champ Prénom et nom est obligatoire'
      )
      await expect(page).toHaveURL(/\/inscription/)

      // AND: no account was created
      const stored = await executeQuery('SELECT id FROM auth."user" WHERE email = $1', [
        MEMBER.email,
      ])
      expect(stored.rows).toHaveLength(0)
    }
  )

  test(
    'APP-PAGES-AUTH-SIGN-UP-NAME-REGRESSION: a person signs up with her name on a French sign-up page and is greeted by it',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: one boot serves both steps: the French sign-up page asking for the name
      await startServerWithSchema(associationApp)

      await test.step('APP-PAGES-AUTH-046: an empty name is refused in French and creates no account', async () => {
        await page.goto('/inscription')
        await submitSignUp(page, '')
        await expect(page.locator('#signup-form')).toContainText(
          'Le champ Prénom et nom est obligatoire'
        )
        const stored = await executeQuery('SELECT id FROM auth."user" WHERE email = $1', [
          MEMBER.email,
        ])
        expect(stored.rows).toHaveLength(0)
      })

      await test.step('APP-PAGES-AUTH-045: the name input is drawn first and the account carries the typed name', async () => {
        await page.goto('/inscription')
        const form = page.locator('#signup-form')
        await expect(form.locator('input:visible').first()).toHaveAttribute('autocomplete', 'name')
        await submitSignUp(page, MEMBER.name)
        await expect(page.getByText('Bonjour Ada Lovelace')).toBeVisible()
        const stored = await executeQuery('SELECT name FROM auth."user" WHERE email = $1', [
          MEMBER.email,
        ])
        expect(stored.rows[0]?.name).toBe(MEMBER.name)
      })
    }
  )
})
