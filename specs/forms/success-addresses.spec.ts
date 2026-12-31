/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import AxeBuilder from '@axe-core/playwright'
import { expect, test } from '@/specs/fixtures'
import {
  captureCliCommand,
  cleanupTempConfigFile,
  createTempConfigFile,
} from '@/specs/fixtures/cli'
import type { FormOnSuccess } from '@/domain/models/app/forms'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for where a form's success sends its visitor
 *
 * User Story: US-FORMS-SUCCESS-ADDRESSES
 *
 * A redirect may quote the answers in its address. Quoted in a path or a
 * query, an answer stays on the site the author wrote. Quoted against the host
 * name of an absolute address, it could become part of the host: such an
 * address is warned about when the config is read, and the visitor is never
 * sent to a site the author did not write.
 */

test.use({ serverMode: 'inprocess' })

/** The workshop sign-up: a team name and an email, sent to the address given. */
const signUpAppWith = (onSuccess: FormOnSuccess) => ({
  name: 'workshop-sign-up',
  tables: [
    {
      id: 1,
      name: 'sign_ups',
      fields: [
        { id: 1, name: 'team', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'email', type: 'email' as const, required: true },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
  forms: [
    {
      id: 1,
      name: 'sign-up',
      title: 'Sign up for the workshop',
      submitTo: { table: 'sign_ups' },
      fields: [
        { kind: 'table-field' as const, column: 'team', label: 'Team', required: true },
        { kind: 'table-field' as const, column: 'email', label: 'Email', required: true },
      ],
      display: { submitLabel: 'Sign up' },
      onSuccess,
    },
  ],
})

/** The sign-up, sending its visitor to `url` once it is sent. */
const signUpApp = (url: string) => signUpAppWith({ type: 'redirect', url })

/** The partner site's thank-you page, answered here so nothing leaves the test. */
const answerPartnerSite = async (page: Page): Promise<void> => {
  await page.route('https://partner.example/**', (route) =>
    route.fulfill({ status: 200, contentType: 'text/html', body: '<h1>Thanks</h1>' })
  )
}

/** Fills the sign-up with `team` and sends it. */
const signUp = async (page: Page, team: string): Promise<void> => {
  await page.goto('/forms/sign-up')
  await page.getByLabel('Team').fill(team)
  await page.getByLabel('Email').fill('lea.martin@example.org')
  await page.getByRole('button', { name: 'Sign up' }).click()
}

/**
 * The success page passes axe at WCAG 2.1 level A and AA, by tags, once its
 * buttons are drawn.
 */
const expectSuccessPagePassesWcag = async (page: Page): Promise<void> => {
  await expect(page.getByRole('button', { name: 'Your team page' })).toBeVisible()
  const audit = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze()
  expect(
    audit.violations.map(
      (violation) =>
        `${violation.id} at ${violation.nodes.map((node) => String(node.target)).join(', ')}`
    )
  ).toEqual([])
}

/** APP-FORMS-634, shared by the @spec and the regression. */
const expectRelativeAddressKeepsTheSite = async (page: Page): Promise<void> => {
  await signUp(page, 'kiln-crew')
  await expect.poll(() => new URL(page.url()).pathname).toBe('/thanks/kiln-crew')
  expect(new URL(page.url()).searchParams.get('for')).toBe('lea.martin@example.org')
}

/** APP-FORMS-635, shared by the @spec and the regression. */
const expectAbsoluteAddressKeepsItsOrigin = async (page: Page): Promise<void> => {
  await answerPartnerSite(page)
  await signUp(page, 'kiln-crew')
  await expect.poll(() => new URL(page.url()).origin).toBe('https://partner.example')
  expect(new URL(page.url()).pathname).toBe('/thanks/kiln-crew')
  expect(new URL(page.url()).searchParams.get('for')).toBe('lea.martin@example.org')
}

/** APP-FORMS-636, shared by the @spec and the regression. */
const expectHostAnswerNeverLeavesTheWrittenSite = async (page: Page): Promise<void> => {
  // The config holding the address is read with a warning saying where an answer may go
  const configPath = await createTempConfigFile(
    JSON.stringify(signUpApp('https://partner.example$form.team/thanks')),
    'json'
  )
  const checked = await captureCliCommand('validate', [configPath]).finally(() =>
    cleanupTempConfigFile(configPath)
  )
  expect(checked.exitCode).toBe(0)
  const said = `${checked.stdout}\n${checked.stderr}`
  expect(said).toContain('sign-up')
  expect(said).toMatch(/after the first slash|path or the query/)

  // A visitor whose answer would change the host name is not sent to that host
  const leftFor: string[] = []
  page.on('request', (request) => {
    const host = new URL(request.url()).hostname
    if (host.endsWith('.attacker.example')) leftFor.push(host)
  })
  await page.route('https://**.attacker.example/**', (route) =>
    route.fulfill({ status: 200, contentType: 'text/html', body: '<h1>Elsewhere</h1>' })
  )
  await page.goto('/forms/sign-up')
  const site = new URL(page.url()).origin
  await signUp(page, '.attacker.example')
  await expect.poll(() => new URL(page.url()).origin).toBe(site)
  expect(leftFor).toEqual([])
}

test.describe('US-FORMS-SUCCESS-ADDRESSES: where a form sends its visitor after it is sent', () => {
  test(
    'APP-FORMS-634: a redirect to a path on this site quoting answers in its path and its query sends the visitor there, on this site',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the sign-up, sending its visitor to /thanks/<team>?for=<email>
      await startServerWithSchema(signUpApp('/thanks/$form.team?for=$form.email'))

      // WHEN: Léa signs up the Kiln Crew
      // THEN: she lands on this site's /thanks/kiln-crew, her email in the query
      await expectRelativeAddressKeepsTheSite(page)
    }
  )

  test(
    'APP-FORMS-635: a redirect to an absolute address quoting answers in its path and its query sends the visitor to that site, on the path the answers fill',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the sign-up, sending its visitor to the partner site's thank-you page
      await startServerWithSchema(
        signUpApp('https://partner.example/thanks/$form.team?for=$form.email')
      )

      // WHEN: Léa signs up the Kiln Crew
      // THEN: she lands on the partner site, on the path and query her answers fill
      await expectAbsoluteAddressKeepsItsOrigin(page)
    }
  )

  test(
    'APP-FORMS-636: an absolute redirect quoting an answer against its host name is warned about when the config is read, and an answer that would change the host never sends the visitor to another site',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the sign-up, its address quoting the team right after the host name
      await startServerWithSchema(signUpApp('https://partner.example$form.team/thanks'))

      // WHEN: the author validates the config, then a visitor answers with a host name of her own
      // THEN: the config is read with a warning saying where an answer may go,
      // and the visitor stays on this site rather than reaching the host she typed
      await expectHostAnswerNeverLeavesTheWrittenSite(page)
    }
  )

  test(
    'APP-FORMS-SUCCESS-ADDRESSES-REGRESSION: a sign-up sends its visitor where its author wrote, whatever she answers',
    { tag: ['@regression', '@domain:forms'] },
    async ({ page, startServerWithSchema }) => {
      await test.step('APP-FORMS-634: a relative address quoting answers stays on this site', async () => {
        await startServerWithSchema(signUpApp('/thanks/$form.team?for=$form.email'))
        await expectRelativeAddressKeepsTheSite(page)
      })

      await test.step('APP-FORMS-635: an absolute address quoting answers in its path keeps its origin', async () => {
        await startServerWithSchema(
          signUpApp('https://partner.example/thanks/$form.team?for=$form.email'),
          { freshDatabase: true }
        )
        await expectAbsoluteAddressKeepsItsOrigin(page)
      })

      await test.step('APP-FORMS-636: an answer against the host is warned about and never leaves the written site', async () => {
        await startServerWithSchema(signUpApp('https://partner.example$form.team/thanks'), {
          freshDatabase: true,
        })
        await expectHostAnswerNeverLeavesTheWrittenSite(page)
      })

      await test.step('APP-FORMS-637: a success-page button quoting an answer keeps the site its author wrote', async () => {
        await startServerWithSchema(
          signUpAppWith({
            type: 'successPage',
            title: 'You are signed up',
            message: 'See you at the workshop.',
            actions: [
              {
                label: 'Your team page',
                action: 'navigate',
                url: 'https://partner.example/teams/$form.team',
              },
              {
                label: 'Your team site',
                action: 'navigate',
                url: 'https://partner.example$form.team/home',
              },
            ],
          }),
          { freshDatabase: true }
        )
        await answerPartnerSite(page)
        await page.route('https://**.attacker.example/**', (route) =>
          route.fulfill({ status: 200, contentType: 'text/html', body: '<h1>Elsewhere</h1>' })
        )
        await signUp(page, 'kiln-crew')
        await expectSuccessPagePassesWcag(page)
        await page.getByRole('button', { name: 'Your team page' }).click()
        await expect.poll(() => new URL(page.url()).origin).toBe('https://partner.example')
        expect(new URL(page.url()).pathname).toBe('/teams/kiln-crew')
        await page.goto('/forms/sign-up')
        const site = new URL(page.url()).origin
        await signUp(page, '.attacker.example')
        await page.getByRole('button', { name: 'Your team site' }).click()
        await expect.poll(() => new URL(page.url()).origin).toBe(site)
      })
    }
  )

  test(
    'APP-FORMS-637: a success-page button whose address quotes an answer keeps the site its author wrote: an answer in its path reaches that site, and an answer against its host name never sends the visitor to another site',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the sign-up ending on a success page with two buttons, one quoting the team in its
      // path, one quoting it right after the host name
      await startServerWithSchema(
        signUpAppWith({
          type: 'successPage',
          title: 'You are signed up',
          message: 'See you at the workshop.',
          actions: [
            {
              label: 'Your team page',
              action: 'navigate',
              url: 'https://partner.example/teams/$form.team',
            },
            {
              label: 'Your team site',
              action: 'navigate',
              url: 'https://partner.example$form.team/home',
            },
          ],
        })
      )
      await answerPartnerSite(page)
      await page.route('https://**.attacker.example/**', (route) =>
        route.fulfill({ status: 200, contentType: 'text/html', body: '<h1>Elsewhere</h1>' })
      )

      // WHEN: Léa signs up the Kiln Crew
      await signUp(page, 'kiln-crew')

      // THEN: the success page passes axe at WCAG 2.1 A and AA
      await expectSuccessPagePassesWcag(page)

      // WHEN: she follows the team page button
      await page.getByRole('button', { name: 'Your team page' }).click()

      // THEN: she reaches the partner site, on the path her answer fills
      await expect.poll(() => new URL(page.url()).origin).toBe('https://partner.example')
      expect(new URL(page.url()).pathname).toBe('/teams/kiln-crew')

      // WHEN: a visitor whose answer is a host name of her own follows the team site button
      await page.goto('/forms/sign-up')
      const site = new URL(page.url()).origin
      await signUp(page, '.attacker.example')
      await page.getByRole('button', { name: 'Your team site' }).click()

      // THEN: she is not sent to the host she typed: she stays on this site
      await expect.poll(() => new URL(page.url()).origin).toBe(site)
    }
  )
})
