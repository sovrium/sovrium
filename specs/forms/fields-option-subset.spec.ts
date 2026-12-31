/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, findSubmissionsByFormName, test } from '@/specs/fixtures'
import {
  captureCliCommand,
  cleanupTempConfigFile,
  createTempConfigFile,
} from '@/specs/fixtures/cli'
import { extractUrlFromEmail } from '@/specs/fixtures/email'
import type { FormField } from '@/domain/models/app/forms'
import type { APIRequestContext, Locator, Page } from '@playwright/test'

/**
 * E2E specs for a form field that offers only some of its column's options.
 *
 * Source story: docs/user-stories/as-developer/forms/fields-option-subset.md
 *
 * Validates: US-FORMS-FIELDS-OPTION-SUBSET
 *
 * A table field bound to a `single-select` or `multi-select` column offers every
 * option of the column, unless it lists the ones it offers in `options`. The
 * list is an allow-list: a value the column gains later is not offered until
 * the form names it, and a submitted value outside the list is refused as a
 * value the column does not hold — so an option kept for the people running the
 * app is never offered to, nor accepted from, the people filling the form.
 */

test.use({ serverMode: 'inprocess' })

/** A coworking space's membership requests: the plan asked for, and the extras. */
const membershipApp = {
  name: 'coworking',
  tables: [
    {
      id: 1,
      name: 'memberships',
      fields: [
        { id: 1, name: 'email', type: 'email' as const, required: true },
        {
          id: 2,
          name: 'plan',
          type: 'single-select' as const,
          options: ['day-pass', 'flex-desk', 'fixed-desk', 'private-office', 'founding-member'],
        },
        {
          id: 3,
          name: 'extras',
          type: 'multi-select' as const,
          options: ['locker', 'mail-handling', 'parking', 'staff-badge'],
        },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
  forms: [
    {
      id: 1,
      name: 'join',
      title: 'Become a member',
      submitTo: { table: 'memberships' },
      fields: [
        { kind: 'table-field' as const, column: 'email', label: 'Email', required: true },
        {
          kind: 'table-field' as const,
          column: 'plan',
          label: 'Plan',
          required: true,
          options: [
            { value: 'flex-desk', label: 'Flex desk, any free seat' },
            { value: 'day-pass' },
            { value: 'fixed-desk' },
            { value: 'private-office' },
          ],
        },
        {
          kind: 'table-field' as const,
          column: 'extras',
          label: 'Extras',
          options: [{ value: 'locker' }, { value: 'mail-handling' }, { value: 'parking' }],
        },
      ],
    },
  ],
  pages: [
    {
      name: 'home',
      path: '/',
      meta: { lang: 'en-US', title: 'Join the space', description: 'Membership request' },
      components: [
        { type: 'text' as const, element: 'h1' as const, content: 'Work from our space' },
        { type: 'form' as const, formRef: 'join' },
      ],
    },
  ],
}

/** The same app, its join form letting a member correct her request for two days. */
const editableMembershipApp = {
  ...membershipApp,
  forms: [{ ...membershipApp.forms[0]!, editAfterSubmit: { window: '48h' } }],
}

/** The same app, its join form listing no options on its Plan field. */
const membershipAppOfferingEveryPlan = {
  ...membershipApp,
  forms: [
    {
      ...membershipApp.forms[0]!,
      fields: [
        { kind: 'table-field' as const, column: 'email', label: 'Email', required: true },
        { kind: 'table-field' as const, column: 'plan', label: 'Plan', required: true },
      ],
    },
  ],
}

/** The same app with the `join` form's fields replaced, for a config only validated. */
const withJoinFields = (fields: readonly Record<string, unknown>[]): Record<string, unknown> => ({
  ...membershipApp,
  forms: [{ ...membershipApp.forms[0], fields }],
})

/** The same app with the `join` form's fields and `submitTo.mapping` replaced, for a config only validated. */
const withMapping = (
  fields: readonly Record<string, unknown>[],
  mapping: Readonly<Record<string, string>>
): Record<string, unknown> => ({
  ...membershipApp,
  forms: [{ ...membershipApp.forms[0], submitTo: { table: 'memberships', mapping }, fields }],
})

/** The join form, its Plan field starting from the plan a partner's link names in `?plan=`. */
const linkedPlanApp = {
  ...membershipApp,
  forms: [
    {
      ...membershipApp.forms[0]!,
      fields: [
        { kind: 'table-field' as const, column: 'email', label: 'Email', required: true },
        {
          kind: 'table-field' as const,
          column: 'plan',
          label: 'Plan',
          required: true,
          options: [
            { value: 'flex-desk' },
            { value: 'day-pass' },
            { value: 'fixed-desk' },
            { value: 'private-office' },
          ],
          defaultValue: '$query.plan',
        },
      ],
    },
  ],
}

/** Every plan the coworking space knows, the team-granted founding-member plan included. */
const everyPlan = ['day-pass', 'flex-desk', 'fixed-desk', 'private-office', 'founding-member']

/**
 * The renewal form, embedded on each member's page: its Plan field is hidden,
 * offers the four public plans, files `flex-desk` when nothing fills it, and
 * takes the member's current plan from the page (`plan`, the page's prefill).
 */
const renewalApp = (plan: string) => ({
  name: 'coworking-renewals',
  tables: [
    {
      id: 1,
      name: 'members',
      fields: [
        { id: 1, name: 'full_name', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'plan', type: 'single-select' as const, options: everyPlan },
      ],
      permissions: { read: 'all' as const },
    },
    {
      id: 2,
      name: 'renewals',
      fields: [
        { id: 1, name: 'email', type: 'email' as const, required: true },
        { id: 2, name: 'plan', type: 'single-select' as const, options: everyPlan },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
  forms: [
    {
      id: 1,
      name: 'renew',
      title: 'Renew your membership',
      submitTo: { table: 'renewals' },
      fields: [
        { kind: 'table-field' as const, column: 'email', label: 'Email', required: true },
        {
          kind: 'table-field' as const,
          column: 'plan',
          hidden: true,
          defaultValue: 'flex-desk',
          options: [
            { value: 'flex-desk' },
            { value: 'day-pass' },
            { value: 'fixed-desk' },
            { value: 'private-office' },
          ],
        },
      ],
    },
  ],
  pages: [
    {
      name: 'member',
      path: '/members/:id',
      dataSource: { table: 'members', mode: 'single' as const, param: 'id' },
      components: [
        { type: 'form' as const, formRef: 'renew', inlinePrefill: { prefill: { plan } } },
      ],
    },
  ],
})

/** A choice field's Select trigger, found by the name of the field it answers. */
const choiceTrigger = (scope: Page | Locator, name: string): Locator =>
  scope.locator(`[role="combobox"][data-name="${name}"]`)

/** Open a Select and read the stored values of its real options in order, then close it. */
async function offeredValues(trigger: Locator): Promise<string[]> {
  await expect(trigger).toBeEnabled()
  await trigger.click()
  const listbox = trigger.page().getByRole('listbox')
  await expect(listbox.getByRole('option').first()).toBeVisible()
  const values = await listbox
    .getByRole('option')
    .evaluateAll((elements) =>
      elements.map((element) => element.getAttribute('data-value') ?? '').filter((v) => v !== '')
    )
  await trigger.page().keyboard.press('Escape')
  await expect(listbox).toBeHidden()
  return values
}

/** Open a member's page, fill the renewal form's email and submit it, returning the answer. */
async function renewFrom(page: Page, path: string, email: string) {
  await page.goto(path)
  await page.locator('input[name="email"]').fill(email)
  const answer = page.waitForResponse(
    (r) => r.url().includes('/api/forms/renew/submissions') && r.request().method() === 'POST'
  )
  await page.locator('button[type="submit"]').click()
  return answer
}

/** Validate `config` with the CLI and assert it is refused with every phrase in `mustSay`. */
async function expectValidateRefuses(
  config: Record<string, unknown>,
  mustSay: readonly string[]
): Promise<void> {
  const configPath = await createTempConfigFile(JSON.stringify(config), 'json')
  try {
    const result = await captureCliCommand('validate', [configPath])
    expect(result.exitCode).toBe(1)
    for (const phrase of mustSay) expect(result.stderr).toContain(phrase)
  } finally {
    await cleanupTempConfigFile(configPath)
  }
}

/** Validate `config` with the CLI and assert it is accepted (the positive control). */
async function expectValidateAccepts(config: Record<string, unknown>): Promise<void> {
  const configPath = await createTempConfigFile(JSON.stringify(config), 'json')
  try {
    const result = await captureCliCommand('validate', [configPath])
    expect(result.stderr).toBe('')
    expect(result.exitCode).toBe(0)
  } finally {
    await cleanupTempConfigFile(configPath)
  }
}

test.describe('US-FORMS-FIELDS-OPTION-SUBSET: a form field offers only the options it lists', () => {
  test(
    'APP-FORMS-356: a select field with options offers only the listed values, in the listed order, on the form page and embedded alike, while a field without options offers every option of its column',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the coworking space's join form, whose Plan field offers four of
      // the column's five plans — the founding-member plan is granted by the
      // team, never asked for — and whose Extras field leaves the staff badge out
      await startServerWithSchema(membershipApp)

      // WHEN: a visitor opens the form on its own page
      await page.goto('/forms/join')

      // THEN: Plan offers exactly the four listed plans, in the order listed
      expect(await offeredValues(choiceTrigger(page, 'plan'))).toEqual([
        'flex-desk',
        'day-pass',
        'fixed-desk',
        'private-office',
      ])

      // AND: the option the form renames reads as the form names it
      await choiceTrigger(page, 'plan').click()
      await expect(
        page.getByRole('listbox').getByRole('option', { name: 'Flex desk, any free seat' })
      ).toHaveAttribute('data-value', 'flex-desk')
      await page.keyboard.press('Escape')

      // AND: Extras offers the three listed extras, never the staff badge
      expect(await offeredValues(choiceTrigger(page, 'extras'))).toEqual([
        'locker',
        'mail-handling',
        'parking',
      ])

      // AND: the page names the withheld values nowhere, not even in the data
      // the Select loads from
      const served = await (await page.request.get('/forms/join')).text()
      expect(served).not.toContain('founding-member')
      expect(served).not.toContain('staff-badge')

      // WHEN: the same form is opened where the home page embeds it
      await page.goto('/')

      // THEN: it offers the same four plans, and names the withheld one nowhere
      expect(await offeredValues(choiceTrigger(page, 'plan'))).toEqual([
        'flex-desk',
        'day-pass',
        'fixed-desk',
        'private-office',
      ])
      expect(await (await page.request.get('/')).text()).not.toContain('founding-member')

      // WHEN (control): the form lists no options on its Plan field
      await startServerWithSchema(membershipAppOfferingEveryPlan, { freshDatabase: true })
      await page.goto('/forms/join')

      // THEN: Plan offers every plan of the column, in the column's order
      expect(await offeredValues(choiceTrigger(page, 'plan'))).toEqual([
        'day-pass',
        'flex-desk',
        'fixed-desk',
        'private-office',
        'founding-member',
      ])
    }
  )

  test(
    'APP-FORMS-357: a submitted value the field does not offer is refused exactly as a value the column does not hold, and nothing is stored, while an offered value is filed',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: the join form, which offers four plans and three extras
      await startServerWithSchema(membershipApp)

      // WHEN: someone posts, by hand, the founding-member plan the form withholds
      const withheld = await request.post('/api/forms/join/submissions', {
        data: { email: 'ines@studio-nord.example', plan: 'founding-member' },
      })

      // AND: a plan the column does not hold at all
      const unknown = await request.post('/api/forms/join/submissions', {
        data: { email: 'ines@studio-nord.example', plan: 'penthouse' },
      })

      // THEN: both are refused alike — 400, the Plan field named, the same words
      // — so the refusal does not tell a withheld value from an unknown one
      expect(unknown.status()).toBe(400)
      expect(withheld.status()).toBe(400)
      const withheldBody = await withheld.json()
      expect(withheldBody).toEqual(await unknown.json())
      expect(withheldBody.fieldErrors).toEqual([{ name: 'plan', message: expect.any(String) }])

      // WHEN: a multi-choice answer carries one extra the field withholds among
      // two it offers
      const mixedExtras = await request.post('/api/forms/join/submissions', {
        data: {
          email: 'ines@studio-nord.example',
          plan: 'flex-desk',
          extras: ['locker', 'staff-badge'],
        },
      })

      // THEN: the whole submission is refused, naming Extras
      expect(mixedExtras.status()).toBe(400)
      expect((await mixedExtras.json()).fieldErrors).toEqual([
        { name: 'extras', message: expect.any(String) },
      ])

      // AND: none of the refused posts left a row
      expect((await executeQuery('SELECT id FROM memberships')).rows).toHaveLength(0)

      // WHEN (control): the same visitor submits an offered plan and offered extras
      const offered = await request.post('/api/forms/join/submissions', {
        data: {
          email: 'ines@studio-nord.example',
          plan: 'private-office',
          extras: ['locker', 'parking'],
        },
      })

      // THEN: it is filed with what was chosen
      expect(offered.status()).toBe(201)
      const rows = await executeQuery('SELECT email, plan FROM memberships')
      expect(rows.rows).toEqual([{ email: 'ines@studio-nord.example', plan: 'private-office' }])
    }
  )

  test(
    'APP-FORMS-358: options naming a value the column does not hold, listing a value twice, set on a column without options, or a defaultValue outside them are each refused when the config is validated, naming the form, the field and the value',
    { tag: ['@spec', '@domain:forms'] },
    async () => {
      const email = { kind: 'table-field', column: 'email', label: 'Email', required: true }

      // GIVEN: the join form, its Plan field listing a plan the column does not hold
      // WHEN: the config is validated
      // THEN: it is refused, naming the form, the column and the stray value
      await expectValidateRefuses(
        withJoinFields([
          email,
          {
            kind: 'table-field',
            column: 'plan',
            options: [{ value: 'flex-desk' }, { value: 'hot-desk' }],
          },
        ]),
        ['join', 'plan', 'hot-desk', 'options']
      )

      // AND: a value listed twice is refused, naming it
      await expectValidateRefuses(
        withJoinFields([
          email,
          {
            kind: 'table-field',
            column: 'plan',
            options: [{ value: 'flex-desk' }, { value: 'day-pass' }, { value: 'flex-desk' }],
          },
        ]),
        ['join', 'plan', 'flex-desk', 'options']
      )

      // AND: options on a column that has no options of its own is refused
      await expectValidateRefuses(
        withJoinFields([{ ...email, options: [{ value: 'ines@studio-nord.example' }] }]),
        ['join', 'email', 'options', 'single-select']
      )

      // AND: a defaultValue the field does not offer is refused, naming it
      await expectValidateRefuses(
        withJoinFields([
          email,
          {
            kind: 'table-field',
            column: 'plan',
            options: [{ value: 'flex-desk' }, { value: 'day-pass' }],
            defaultValue: 'founding-member',
          },
        ]),
        ['join', 'plan', 'founding-member', 'defaultValue']
      )

      // AND (control): the coworking app as written — a subset on a single-select
      // and on a multi-select column, each value one of the column's — validates
      await expectValidateAccepts(membershipApp)
    }
  )

  test(
    'APP-FORMS-359: a field with options may start from a reference such as $query.plan, which validates, preselects an offered value from the link, and is refused at submit, exactly as an unknown value, when the link names a value the field withholds',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, request, executeQuery }) => {
      // GIVEN: the join form, its Plan field offering four plans and starting
      // from the plan a partner's link names in `?plan=`
      // WHEN: the config is validated
      // THEN: it is accepted — a reference is not a value, and the list
      // cannot be checked against a link nobody has opened yet
      await expectValidateAccepts(linkedPlanApp)

      // WHEN: a visitor follows a link naming an offered plan, and submits
      await startServerWithSchema(linkedPlanApp)
      await page.goto('/forms/join?plan=fixed-desk')

      // THEN: Plan starts on that plan
      await expect(page.locator('input[name="plan"]')).toHaveValue('fixed-desk')

      // AND: the submission is filed with it
      await page.locator('input[name="email"]').fill('hugo@atelier-sud.example')
      const filed = page.waitForResponse(
        (response) =>
          response.url().includes('/api/forms/join/submissions') &&
          response.request().method() === 'POST'
      )
      await page.locator('button[type="submit"]').click()
      expect((await filed).status()).toBe(201)
      expect((await executeQuery('SELECT email, plan FROM memberships')).rows).toEqual([
        { email: 'hugo@atelier-sud.example', plan: 'fixed-desk' },
      ])

      // WHEN: a link names the founding-member plan the field withholds, and
      // another a plan the column does not hold, the answer leaving Plan to
      // the link
      const withheld = await request.post('/api/forms/join/submissions?plan=founding-member', {
        data: { email: 'ines@studio-nord.example' },
      })
      const unknown = await request.post('/api/forms/join/submissions?plan=penthouse', {
        data: { email: 'ines@studio-nord.example' },
      })

      // THEN: both are refused alike, naming Plan, and neither leaves a row
      expect(unknown.status()).toBe(400)
      expect(withheld.status()).toBe(400)
      const withheldBody = await withheld.json()
      expect(withheldBody).toEqual(await unknown.json())
      expect(withheldBody.fieldErrors).toEqual([{ name: 'plan', message: expect.any(String) }])
      expect((await executeQuery('SELECT email FROM memberships')).rows).toEqual([
        { email: 'hugo@atelier-sud.example' },
      ])
    }
  )

  test(
    'APP-FORMS-360: an edit through the private edit link carrying a value the field withholds is refused exactly as an unknown value, and the record keeps what was submitted',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: the join form, which lets a member correct her request for two
      // days, and a request she submitted with an offered plan
      await startServerWithSchema(editableMembershipApp)
      const submitted = await request.post('/api/forms/join/submissions', {
        data: { email: 'ines@studio-nord.example', plan: 'flex-desk', extras: ['locker'] },
      })
      expect(submitted.status()).toBe(201)
      const { editUrl } = (await submitted.json()) as { editUrl: string }
      const editRoute = `/api/forms/join/submissions/edit/${editUrl.split('/').at(-1)}`

      // WHEN: she posts, through her edit link, the founding-member plan the
      // field withholds, and then a plan the column does not hold
      const withheld = await request.post(editRoute, {
        data: { email: 'ines@studio-nord.example', plan: 'founding-member', extras: ['locker'] },
      })
      const unknown = await request.post(editRoute, {
        data: { email: 'ines@studio-nord.example', plan: 'penthouse', extras: ['locker'] },
      })

      // THEN: both are refused alike — 400, Plan named, the same words
      expect(unknown.status()).toBe(400)
      expect(withheld.status()).toBe(400)
      const withheldBody = await withheld.json()
      expect(withheldBody).toEqual(await unknown.json())
      expect(withheldBody.fieldErrors).toEqual([{ name: 'plan', message: expect.any(String) }])

      // AND: the record still holds the plan she submitted
      expect((await executeQuery('SELECT email, plan FROM memberships')).rows).toEqual([
        { email: 'ines@studio-nord.example', plan: 'flex-desk' },
      ])

      // WHEN (control): she switches to another offered plan
      const offered = await request.post(editRoute, {
        data: { email: 'ines@studio-nord.example', plan: 'private-office', extras: ['locker'] },
      })

      // THEN: the same record now holds it
      expect(offered.status()).toBe(200)
      expect((await executeQuery('SELECT email, plan FROM memberships')).rows).toEqual([
        { email: 'ines@studio-nord.example', plan: 'private-office' },
      ])
    }
  )

  test(
    'APP-FORMS-361: submitTo.mapping writing a column a field narrows with options, or carrying that field to another column, is refused when the config is validated, naming the form, the field and the column',
    { tag: ['@spec', '@domain:forms'] },
    async () => {
      const email = { kind: 'table-field', column: 'email', label: 'Email', required: true }
      const narrowedPlan = {
        kind: 'table-field',
        column: 'plan',
        label: 'Plan',
        options: [{ value: 'flex-desk' }, { value: 'day-pass' }],
      }
      const everyPlan = { kind: 'table-field', column: 'plan', label: 'Plan' }
      const requestedPlan = {
        kind: 'standalone',
        name: 'requested_plan',
        label: 'Requested plan',
        inputType: 'short-text',
      }

      // GIVEN: the join form narrows Plan, and a free-text field beside it is
      // mapped onto the same plan column — a way around the list
      // WHEN: the config is validated
      // THEN: it is refused, naming the form, the mapped field and the column
      await expectValidateRefuses(
        withMapping([email, narrowedPlan, requestedPlan], { requested_plan: 'plan' }),
        ['join', 'requested_plan', 'plan', 'options']
      )

      // AND: carrying the narrowed field itself to another column is refused,
      // its list having been checked against the column it names
      await expectValidateRefuses(withMapping([email, narrowedPlan], { plan: 'extras' }), [
        'join',
        'plan',
        'extras',
        'options',
      ])

      // AND (control): the same mapping with Plan offering every option of its
      // column validates — only a narrowed column is protected
      await expectValidateAccepts(
        withMapping([email, everyPlan, requestedPlan], { requested_plan: 'plan' })
      )
    }
  )

  test(
    'APP-FORMS-369: a literal prefill value, from the form or from a page embedding it, that a field with options does not offer is refused when the config is validated, naming the form, the field, the value and where it was written',
    { tag: ['@spec', '@domain:forms'] },
    async () => {
      const email = { kind: 'table-field', column: 'email', label: 'Email', required: true }
      const hiddenPlan = {
        kind: 'table-field',
        column: 'plan',
        hidden: true,
        defaultValue: 'flex-desk',
        options: [{ value: 'flex-desk' }, { value: 'day-pass' }, { value: 'fixed-desk' }],
      }
      const joinForm = membershipApp.forms[0]!

      // GIVEN: the join form files every request under a hidden Plan that
      // offers three public plans, and its own prefill names the
      // founding-member plan the field withholds — the hidden input would
      // carry it on every submission, and every submission would be refused
      // WHEN: the config is validated
      // THEN: it is refused, naming the form, the field, the value and `prefill`
      await expectValidateRefuses(
        {
          ...membershipApp,
          forms: [
            { ...joinForm, prefill: { plan: 'founding-member' }, fields: [email, hiddenPlan] },
          ],
        },
        ['join', 'plan', 'founding-member', 'prefill']
      )

      // AND: the same value written in the inlinePrefill of the page embedding
      // the form is refused, naming the page as well
      await expectValidateRefuses(
        {
          ...membershipApp,
          forms: [{ ...joinForm, fields: [email, hiddenPlan] }],
          pages: [
            {
              ...membershipApp.pages[0]!,
              components: [
                {
                  type: 'form',
                  formRef: 'join',
                  inlinePrefill: { prefill: { plan: 'founding-member' } },
                },
              ],
            },
          ],
        },
        ['home', 'join', 'plan', 'founding-member', 'inlinePrefill']
      )

      // AND (control): an offered literal in the form's prefill, and a
      // reference in the page's inlinePrefill — known only when a page is
      // opened — both validate
      await expectValidateAccepts({
        ...membershipApp,
        forms: [{ ...joinForm, prefill: { plan: 'fixed-desk' }, fields: [email, hiddenPlan] }],
        pages: [
          {
            ...membershipApp.pages[0]!,
            components: [
              {
                type: 'form',
                formRef: 'join',
                inlinePrefill: { prefill: { plan: '$query.plan' } },
              },
            ],
          },
        ],
      })
    }
  )

  test(
    'APP-FORMS-370: a hidden field with options and a defaultValue, filled by the server with a value it does not offer, is refused naming the field and the value, while a value a link may carry is still refused exactly as an unknown one',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, request, executeQuery }) => {
      // GIVEN: each member's page embeds the renewal form, whose hidden Plan
      // takes the member's current plan from the page; Hugo holds a fixed
      // desk, and Ines the founding-member plan the team granted her, which
      // the form does not offer
      await startServerWithSchema(renewalApp('$parent.plan'))
      await executeQuery(
        "INSERT INTO members (id, full_name, plan) VALUES (1, 'Hugo Martin', 'fixed-desk'), (2, 'Ines Moreau', 'founding-member')"
      )

      // WHEN (control): Hugo renews from his page
      await page.goto('/members/1')
      await page.locator('input[name="email"]').fill('hugo@atelier-sud.example')
      const hugoRenewal = page.waitForResponse(
        (r) => r.url().includes('/api/forms/renew/submissions') && r.request().method() === 'POST'
      )
      await page.locator('button[type="submit"]').click()

      // THEN: his renewal is filed under the plan the page carried
      expect((await hugoRenewal).status()).toBe(201)
      expect((await executeQuery('SELECT email, plan FROM renewals')).rows).toEqual([
        { email: 'hugo@atelier-sud.example', plan: 'fixed-desk' },
      ])

      // WHEN: Ines renews from her page, leaving the hidden Plan as the page
      // filled it
      await page.goto('/members/2')
      await page.locator('input[name="email"]').fill('ines@studio-nord.example')
      const inesRenewal = page.waitForResponse(
        (r) => r.url().includes('/api/forms/renew/submissions') && r.request().method() === 'POST'
      )
      await page.locator('button[type="submit"]').click()

      // THEN: it is refused, and the answer names the hidden Plan and the value
      // the form filled it with — she chose neither, so a generic "not
      // accepted" would leave her, and the operator, nothing to act on
      const refused = await inesRenewal
      expect(refused.status()).toBe(400)
      const refusal = (await refused.json()) as {
        fieldErrors: { name: string; message: string }[]
      }
      expect(refusal.fieldErrors).toHaveLength(1)
      expect(refusal.fieldErrors[0]!.name).toBe('plan')
      expect(refusal.fieldErrors[0]!.message).toContain('founding-member')

      // AND: nothing was filed for her
      expect((await executeQuery('SELECT email FROM renewals ORDER BY id')).rows).toEqual([
        { email: 'hugo@atelier-sud.example' },
      ])

      // WHEN (control): the page fills Plan from the link it was opened with
      // instead — a value the visitor writes herself — and a post carries the
      // withheld plan, then a plan the column does not hold
      await startServerWithSchema(renewalApp('$query.plan'), { freshDatabase: true })
      const withheld = await request.post('/api/forms/renew/submissions', {
        data: { email: 'ines@studio-nord.example', plan: 'founding-member' },
      })
      const unknown = await request.post('/api/forms/renew/submissions', {
        data: { email: 'ines@studio-nord.example', plan: 'penthouse' },
      })

      // THEN: both are refused alike, and neither answer names the value
      expect(unknown.status()).toBe(400)
      expect(withheld.status()).toBe(400)
      const withheldBody = await withheld.json()
      expect(withheldBody).toEqual(await unknown.json())
      expect(JSON.stringify(withheldBody)).not.toContain('founding-member')
    }
  )

  test(
    'APP-FORMS-FIELDS-OPTION-SUBSET-REGRESSION: a form offers, and accepts, only the options its field lists',
    { tag: ['@regression', '@domain:forms'] },
    async ({ startServerWithSchema, page, request, executeQuery }) => {
      // GIVEN: the coworking space's join form, which lets a member correct her
      // request (no step below depends on it but APP-FORMS-360, so one boot serves all)
      await startServerWithSchema(editableMembershipApp)

      await test.step('APP-FORMS-356: a select field with options offers only the listed values, in the listed order', async () => {
        await page.goto('/forms/join')
        expect(await offeredValues(choiceTrigger(page, 'plan'))).toEqual([
          'flex-desk',
          'day-pass',
          'fixed-desk',
          'private-office',
        ])
        expect(await (await page.request.get('/forms/join')).text()).not.toContain(
          'founding-member'
        )
      })

      await test.step('APP-FORMS-357: a submitted value the field does not offer is refused as a value the column does not hold', async () => {
        const withheld = await request.post('/api/forms/join/submissions', {
          data: { email: 'ines@studio-nord.example', plan: 'founding-member' },
        })
        const unknown = await request.post('/api/forms/join/submissions', {
          data: { email: 'ines@studio-nord.example', plan: 'penthouse' },
        })
        expect(withheld.status()).toBe(400)
        expect(await withheld.json()).toEqual(await unknown.json())
        expect((await executeQuery('SELECT id FROM memberships')).rows).toHaveLength(0)
      })

      await test.step('APP-FORMS-360: an edit through the edit link carrying a withheld value is refused as an unknown value', async () => {
        const submitted = await request.post('/api/forms/join/submissions', {
          data: { email: 'ines@studio-nord.example', plan: 'flex-desk' },
        })
        expect(submitted.status()).toBe(201)
        const { editUrl } = (await submitted.json()) as { editUrl: string }
        const editRoute = `/api/forms/join/submissions/edit/${editUrl.split('/').at(-1)}`
        const withheld = await request.post(editRoute, {
          data: { email: 'ines@studio-nord.example', plan: 'founding-member' },
        })
        const unknown = await request.post(editRoute, {
          data: { email: 'ines@studio-nord.example', plan: 'penthouse' },
        })
        expect(withheld.status()).toBe(400)
        expect(await withheld.json()).toEqual(await unknown.json())
        expect((await executeQuery('SELECT plan FROM memberships')).rows).toEqual([
          { plan: 'flex-desk' },
        ])
      })

      await test.step('APP-FORMS-358: options naming a value the column does not hold are refused when the config is validated', async () => {
        await expectValidateRefuses(
          withJoinFields([
            { kind: 'table-field', column: 'email', label: 'Email', required: true },
            {
              kind: 'table-field',
              column: 'plan',
              options: [{ value: 'flex-desk' }, { value: 'hot-desk' }],
            },
          ]),
          ['join', 'plan', 'hot-desk', 'options']
        )
        await expectValidateAccepts(membershipApp)
      })

      await test.step('APP-FORMS-359: a field with options may start from a reference such as $query.plan, which validates', async () => {
        await expectValidateAccepts(linkedPlanApp)
      })

      await test.step('APP-FORMS-369: a literal prefill outside the options of a narrowed field, from the form or an embedding page, is refused when the config is validated', async () => {
        const email = { kind: 'table-field', column: 'email', label: 'Email', required: true }
        const hiddenPlan = {
          kind: 'table-field',
          column: 'plan',
          hidden: true,
          defaultValue: 'flex-desk',
          options: [{ value: 'flex-desk' }, { value: 'day-pass' }, { value: 'fixed-desk' }],
        }
        const joinForm = membershipApp.forms[0]!
        const embedding = (plan: string) => [
          {
            ...membershipApp.pages[0]!,
            components: [{ type: 'form', formRef: 'join', inlinePrefill: { prefill: { plan } } }],
          },
        ]
        await expectValidateRefuses(
          {
            ...membershipApp,
            forms: [
              { ...joinForm, prefill: { plan: 'founding-member' }, fields: [email, hiddenPlan] },
            ],
          },
          ['join', 'plan', 'founding-member', 'prefill']
        )
        await expectValidateRefuses(
          {
            ...membershipApp,
            forms: [{ ...joinForm, fields: [email, hiddenPlan] }],
            pages: embedding('founding-member'),
          },
          ['home', 'join', 'plan', 'founding-member', 'inlinePrefill']
        )
        await expectValidateAccepts({
          ...membershipApp,
          forms: [{ ...joinForm, prefill: { plan: 'fixed-desk' }, fields: [email, hiddenPlan] }],
          pages: embedding('$query.plan'),
        })
      })

      await test.step('APP-FORMS-361: submitTo.mapping writing a narrowed column, or carrying its field away, is refused when the config is validated', async () => {
        const email = { kind: 'table-field', column: 'email', label: 'Email', required: true }
        const narrowedPlan = {
          kind: 'table-field',
          column: 'plan',
          options: [{ value: 'flex-desk' }, { value: 'day-pass' }],
        }
        const requestedPlan = {
          kind: 'standalone',
          name: 'requested_plan',
          inputType: 'short-text',
        }
        await expectValidateRefuses(
          withMapping([email, narrowedPlan, requestedPlan], { requested_plan: 'plan' }),
          ['join', 'requested_plan', 'plan', 'options']
        )
        await expectValidateRefuses(withMapping([email, narrowedPlan], { plan: 'extras' }), [
          'join',
          'plan',
          'extras',
          'options',
        ])
      })

      await test.step('APP-FORMS-370: a value the form filled into a hidden field its options refuse is named, while a value a link may carry is refused as an unknown one', async () => {
        // A reboot: the renewal form, embedded on each member's page, fills
        // its hidden Plan from the member record the page shows
        await startServerWithSchema(renewalApp('$parent.plan'), { freshDatabase: true })
        await executeQuery(
          "INSERT INTO members (id, full_name, plan) VALUES (1, 'Hugo Martin', 'fixed-desk'), (2, 'Ines Moreau', 'founding-member')"
        )
        expect((await renewFrom(page, '/members/1', 'hugo@atelier-sud.example')).status()).toBe(201)
        const refused = await renewFrom(page, '/members/2', 'ines@studio-nord.example')
        expect(refused.status()).toBe(400)
        const refusal = (await refused.json()) as {
          fieldErrors: { name: string; message: string }[]
        }
        expect(refusal.fieldErrors).toHaveLength(1)
        expect(refusal.fieldErrors[0]!.name).toBe('plan')
        expect(refusal.fieldErrors[0]!.message).toContain('founding-member')
        expect((await executeQuery('SELECT email, plan FROM renewals ORDER BY id')).rows).toEqual([
          { email: 'hugo@atelier-sud.example', plan: 'fixed-desk' },
        ])

        // A reboot: the page fills Plan from the link instead, which the visitor writes
        await startServerWithSchema(renewalApp('$query.plan'), { freshDatabase: true })
        const withheld = await request.post('/api/forms/renew/submissions', {
          data: { email: 'ines@studio-nord.example', plan: 'founding-member' },
        })
        const unknown = await request.post('/api/forms/renew/submissions', {
          data: { email: 'ines@studio-nord.example', plan: 'penthouse' },
        })
        expect(withheld.status()).toBe(400)
        const withheldBody = await withheld.json()
        expect(withheldBody).toEqual(await unknown.json())
        expect(JSON.stringify(withheldBody)).not.toContain('founding-member')
      })

      await test.step('APP-FORMS-529: an option with visibleWhen is offered only while its condition holds', async () => {
        await startServerWithSchema(
          {
            ...weekendApp('options-by-day-app', [
              { ...dayQuestion, defaultValue: '$query.day' },
              workshopQuestion,
              lunchQuestion,
              {
                kind: 'table-field' as const,
                column: 'pass',
                label: 'Pass',
                options: [{ value: 'day' }, { value: 'family', visibleWhen: onSunday }],
              },
            ]),
            languages: {
              default: 'en',
              supported: [
                { code: 'en', locale: 'en-GB', label: 'English', direction: 'ltr' as const },
                { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' as const },
              ],
              translations: { en: {}, fr: {} },
            },
          },
          { freshDatabase: true }
        )
        await page.goto('/forms/open-weekend')
        expect(await offeredValues(choiceTrigger(page, 'workshop'))).toEqual(['tasting'])
        await pickDay(page, 'Saturday')
        expect(await offeredValues(choiceTrigger(page, 'workshop'))).toEqual([
          'bread',
          'pasta',
          'tasting',
        ])
        await expect(page.getByRole('radio', { name: 'Sunday brunch' })).toBeHidden()
      })

      await test.step('APP-FORMS-530: a chosen option a later answer withdraws is unchosen, with a polite status', async () => {
        await pickDay(page, 'Sunday')
        await page.getByRole('radio', { name: 'Sunday brunch' }).check()
        await pickDay(page, 'Saturday')
        await expect(page.getByRole('radio', { name: 'Sunday brunch' })).toBeHidden()
        await expect(
          page.getByRole('status').filter({ hasText: 'The choices for Lunch changed' })
        ).toBeVisible()
      })

      await test.step('APP-FORMS-531: a withdrawn option is refused exactly as one the field does not offer', async () => {
        const withdrawn = await postSignup(request, {
          email: 'tom.becker@example.org',
          day: 'sunday',
          workshop: 'bread',
        })
        const unknown = await postSignup(request, {
          email: 'tom.becker@example.org',
          day: 'sunday',
          workshop: 'sushi',
        })
        expect(withdrawn.status()).toBe(400)
        expect(await withdrawn.json()).toEqual(await unknown.json())
        const family = await postSignup(request, {
          email: 'tom.becker@example.org',
          day: 'saturday',
          pass: 'family',
        })
        expect((await family.json()).fieldErrors).toEqual([
          { name: 'pass', message: expect.any(String) },
        ])
      })

      await test.step('APP-FORMS-532: a page served from a link lists the options its answers give', async () => {
        await page.goto('/forms/open-weekend?day=sunday')
        await expect(page.getByRole('radio', { name: 'Sunday brunch' })).toBeVisible()
      })

      await test.step("APP-FORMS-533: an option condition on a ranking's option is refused when validated", async () => {
        await expectValidateRefuses(
          weekendApp('options-refused-config-app', [
            dayQuestion,
            {
              kind: 'standalone' as const,
              name: 'preference',
              label: 'Rank the workshops',
              inputType: 'ranking' as const,
              options: [{ value: 'bread', visibleWhen: onSaturday }, { value: 'cheese' }],
            },
          ]),
          ['open-weekend', 'preference']
        )
      })

      await test.step('APP-FORMS-548: a one-question form does not offer an option its condition withdraws, and unchooses one withdrawn', async () => {
        await startServerWithSchema(
          weekendApp('options-one-question-app', [dayQuestion, lunchQuestion], {
            layout: 'one-question' as const,
          }),
          { freshDatabase: true }
        )
        const brunch = page.getByRole('radio', { name: 'Sunday brunch' })
        await page.goto('/forms/open-weekend')
        await page.getByRole('textbox', { name: 'Email' }).fill('lucia.ferrari@example.org')
        await page.keyboard.press('Enter')
        await page.getByRole('radio', { name: 'Saturday', exact: true }).check()
        await expect(page.getByRole('radio', { name: 'Picnic basket' })).toBeVisible()
        await expect(brunch).toBeHidden()
        await page.getByRole('button', { name: /previous/i }).click()
        await page.getByRole('radio', { name: 'Sunday', exact: true }).check()
        await brunch.check()
        // (choosing the brunch moved on to the review, so the day is two screens back)
        await page.getByRole('button', { name: /previous/i }).click()
        await page.getByRole('button', { name: /previous/i }).click()
        await page.getByRole('radio', { name: 'Saturday', exact: true }).check()
        await expect(brunch).toBeHidden()
        await expect(page.locator('input[name="lunch"][value="brunch"]')).not.toBeChecked()
      })

      await test.step('APP-FORMS-551: a standalone choice question refuses a posted value outside its options, conditions or not', async () => {
        await startServerWithSchema(
          weekendApp('options-plain-refused-app', [
            dayQuestion,
            {
              kind: 'standalone' as const,
              name: 'tshirt',
              label: 'T-shirt size',
              inputType: 'select' as const,
              options: [
                { value: 's', label: 'Small' },
                { value: 'm', label: 'Medium' },
              ],
            },
            {
              kind: 'standalone' as const,
              name: 'ticket',
              label: 'Ticket',
              inputType: 'radio' as const,
              options: [{ value: 'one-day', label: 'One day' }],
            },
            {
              kind: 'standalone' as const,
              name: 'goodies',
              label: 'Goodies',
              inputType: 'multi-select' as const,
              options: [{ value: 'apron', label: 'An apron' }],
            },
            workshopQuestion,
          ]),
          { freshDatabase: true }
        )
        const email = 'hugo.lefevre@example.org'
        const size = await postSignup(request, { email, tshirt: 'zzz-not-an-option' })
        const ticket = await postSignup(request, { email, ticket: 'vip' })
        const goodies = await postSignup(request, { email, goodies: ['apron', 'free-dinner'] })
        const workshop = await postSignup(request, { email, workshop: 'sushi' })
        const unknownWorkshop = await postSignup(request, { email, workshop: 'zzz-not-an-option' })
        const messageOf = async (response: Awaited<ReturnType<typeof postSignup>>) =>
          ((await response.json()) as { fieldErrors: { name: string; message: string }[] })
            .fieldErrors
        for (const [refused, name] of [
          [size, 'tshirt'],
          [ticket, 'ticket'],
          [goodies, 'goodies'],
        ] as const) {
          expect(refused.status()).toBe(400)
          expect(await messageOf(refused)).toEqual([{ name, message: expect.any(String) }])
        }
        // On one question, a withheld choice and an unknown one read word for word the same.
        expect(await messageOf(workshop)).toEqual(await messageOf(unknownWorkshop))
        // Across questions, the sentence is the same but for the question it names.
        expect(
          sentenceNaming((await messageOf(size))[0]?.message, ['T-shirt size', 'tshirt'])
        ).toBe(sentenceNaming((await messageOf(workshop))[0]?.message, WORKSHOP_NAMES))
        expect(await findSubmissionsByFormName(executeQuery, 'open-weekend')).toHaveLength(0)
        const right = await postSignup(request, {
          email,
          tshirt: 'm',
          ticket: 'one-day',
          goodies: ['apron'],
        })
        expect(right.status()).toBe(201)
      })

      await test.step('APP-FORMS-627: a question reading its choices from a table refuses a filtered-out row and a missing one alike, and files an offered one', async () => {
        await startServerWithSchema(enrolmentApp, { freshDatabase: true })
        await executeQuery(
          `INSERT INTO programmes (name, code, active) VALUES
            ('MSc Marketing', 'MSCM', true),
            ('Executive MBA', 'EMBA', true),
            ('Bachelor in Management', 'BBA', false)`
        )
        const closed = await request.post('/api/forms/enrol/submissions', {
          data: { student: 'Yasmine Haddad', track: 'BBA' },
        })
        expect(closed.status()).toBe(400)
        const closedBody = await closed.text()
        expect(closedBody).toContain('track')
        const missing = await request.post('/api/forms/enrol/submissions', {
          data: { student: 'Yasmine Haddad', track: 'PHD' },
        })
        expect(missing.status()).toBe(400)
        expect((await missing.text()).replaceAll('PHD', 'BBA')).toBe(closedBody)
        const accepted = await request.post('/api/forms/enrol/submissions', {
          data: { student: 'Yasmine Haddad', track: 'EMBA' },
        })
        expect(accepted.status()).toBe(201)
        const filed = await executeQuery('SELECT student, track FROM enrolments')
        expect(filed.rows).toEqual([{ student: 'Yasmine Haddad', track: 'EMBA' }])
      })
    }
  )
})

// ── A cooking school's open weekend: workshops offered by the day picked ────

/** The weekend sign-ups table, its plan column offering a team-only option. */
const weekendTable = {
  id: 1,
  name: 'weekend_signups',
  fields: [
    { id: 1, name: 'email', type: 'email' as const, required: true },
    {
      id: 2,
      name: 'pass',
      type: 'single-select' as const,
      options: ['day', 'weekend', 'family'],
    },
  ],
  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
}

/** Which day the visitor comes. */
const dayQuestion = {
  kind: 'standalone' as const,
  name: 'day',
  label: 'Which day will you come?',
  inputType: 'radio' as const,
  options: [
    { value: 'saturday', label: 'Saturday' },
    { value: 'sunday', label: 'Sunday' },
  ],
}

const onSaturday = { field: 'day', operator: 'eq' as const, value: 'saturday' }
const onSunday = { field: 'day', operator: 'eq' as const, value: 'sunday' }

/** The workshop, a Select whose options follow the day. */
const workshopQuestion = {
  kind: 'standalone' as const,
  name: 'workshop',
  label: 'Which workshop?',
  inputType: 'select' as const,
  options: [
    { value: 'bread', label: 'Sourdough bread', visibleWhen: onSaturday },
    { value: 'pasta', label: 'Fresh pasta', visibleWhen: onSaturday },
    { value: 'cheese', label: 'Cheese making', visibleWhen: onSunday },
    { value: 'tasting', label: 'Open tasting' },
  ],
}

/** The lunch, a radio whose Sunday brunch is offered on Sunday only. */
const lunchQuestion = {
  kind: 'standalone' as const,
  name: 'lunch',
  label: 'Lunch',
  inputType: 'radio' as const,
  options: [
    { value: 'picnic', label: 'Picnic basket' },
    { value: 'brunch', label: 'Sunday brunch', visibleWhen: onSunday },
  ],
}

/** The extras, several of them, the cellar visit offered on Saturday only. */
const extrasQuestion = {
  kind: 'standalone' as const,
  name: 'extras',
  label: 'Which extras?',
  inputType: 'multi-select' as const,
  options: [
    { value: 'apron', label: 'An apron to keep' },
    { value: 'cellar', label: 'Cellar visit', visibleWhen: onSaturday },
    { value: 'recipes', label: 'Printed recipes' },
  ],
}

/** The open weekend sign-up, hosted at `/forms/open-weekend`, asking `fields` after the email. */
const weekendApp = (name: string, fields: readonly FormField[], form: object = {}) => ({
  name,
  tables: [weekendTable],
  forms: [
    {
      id: 1,
      name: 'open-weekend',
      title: 'Open weekend',
      submitTo: { table: 'weekend_signups' },
      fields: [
        { kind: 'table-field' as const, column: 'email', label: 'Email', required: true },
        ...fields,
      ],
      display: { submitLabel: 'Sign me up' },
      ...form,
    },
  ],
  pages: [
    {
      name: 'weekend',
      path: '/weekend',
      meta: { lang: 'en-GB', title: 'Open weekend', description: 'Cook with us' },
      components: [
        { type: 'text' as const, element: 'h1' as const, content: 'Open weekend' },
        { type: 'form' as const, formRef: 'open-weekend' },
      ],
    },
  ],
})

/** Picks the day on the page. */
const pickDay = async (page: Page, day: 'Saturday' | 'Sunday'): Promise<void> => {
  await page.getByRole('radio', { name: day, exact: true }).check()
}

/** The labels a multi-select's chip combobox lists when opened, then closes it. */
const offeredExtras = async (page: Page): Promise<readonly string[]> => {
  const extras = page.getByRole('combobox', { name: 'Which extras?' })
  await extras.click()
  const labels = await page.getByRole('option').allInnerTexts()
  await page.keyboard.press('Escape')
  return labels.map((label) => label.trim())
}

/** Posts one sign-up straight to the endpoint. */
/** The workshop question's label and name, as a refusal may name it. */
const WORKSHOP_NAMES = ['Which workshop?', 'workshop'] as const

/**
 * A refusal with the question it names (its label, else its name) replaced by
 * one placeholder, so two questions' refusals can be compared word for word.
 */
const sentenceNaming = (message: string | undefined, names: readonly string[]) =>
  names.reduce((sentence, name) => sentence.split(name).join('{question}'), message ?? '')

const postSignup = (request: APIRequestContext, data: Record<string, unknown>) =>
  request.post('/api/forms/open-weekend/submissions', { data })

test.describe('US-FORMS-FIELDS-OPTION-SUBSET: options offered by a condition on another answer', () => {
  test(
    'APP-FORMS-529: an option with visibleWhen is offered only while its condition holds, for a radio, a Select and a multi-select, and the page is served with the options a query prefill gives',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, browser }) => {
      // GIVEN: the open weekend asking the day, then a workshop, a lunch and extras that follow it
      await startServerWithSchema(
        weekendApp('options-by-day-app', [
          { ...dayQuestion, defaultValue: '$query.day' },
          workshopQuestion,
          lunchQuestion,
          extrasQuestion,
        ])
      )

      // WHEN: a visitor opens the sign-up, no day picked
      await page.goto('/forms/open-weekend')

      // THEN: only the options with no condition are offered
      expect(await offeredValues(choiceTrigger(page, 'workshop'))).toEqual(['tasting'])
      await expect(page.getByRole('radio', { name: 'Sunday brunch' })).toBeHidden()
      expect(await offeredExtras(page)).toEqual(['An apron to keep', 'Printed recipes'])

      // WHEN: the visitor picks Saturday
      await pickDay(page, 'Saturday')

      // THEN: the Saturday workshops and the cellar visit are offered, the Sunday ones are not
      expect(await offeredValues(choiceTrigger(page, 'workshop'))).toEqual([
        'bread',
        'pasta',
        'tasting',
      ])
      await expect(page.getByRole('radio', { name: 'Sunday brunch' })).toBeHidden()
      expect(await offeredExtras(page)).toEqual([
        'An apron to keep',
        'Cellar visit',
        'Printed recipes',
      ])

      // WHEN: the visitor picks Sunday
      await pickDay(page, 'Sunday')

      // THEN: the Sunday workshop and the brunch are offered, the Saturday ones are not
      expect(await offeredValues(choiceTrigger(page, 'workshop'))).toEqual(['cheese', 'tasting'])
      await expect(page.getByRole('radio', { name: 'Sunday brunch' })).toBeVisible()
      expect(await offeredExtras(page)).toEqual(['An apron to keep', 'Printed recipes'])

      // WHEN: a visitor whose browser runs no scripts follows a link for Sunday
      const noScript = await browser.newContext({
        baseURL: new URL(page.url()).origin,
        javaScriptEnabled: false,
      })
      const still = await noScript.newPage()
      await still.goto('/forms/open-weekend?day=sunday')

      // THEN: the page is served offering the brunch, enabled
      await expect(still.getByRole('radio', { name: 'Sunday brunch' })).toBeVisible()
      await expect(still.getByRole('radio', { name: 'Sunday brunch' })).toBeEnabled()

      // WHEN: the same page is served with no day
      await still.goto('/forms/open-weekend')

      // THEN: the brunch is served withdrawn
      await expect(still.getByRole('radio', { name: 'Sunday brunch' })).toBeHidden()
      await noScript.close()
    }
  )

  test(
    'APP-FORMS-530: a chosen option a later answer withdraws is unchosen and not sent, comes back unchosen, and a polite status says the choices changed, in the page language',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the open weekend in English and French, the lunch offering the brunch on Sunday only
      await startServerWithSchema({
        ...weekendApp('options-withdrawn-app', [dayQuestion, lunchQuestion]),
        languages: {
          default: 'en',
          supported: [
            { code: 'en', locale: 'en-GB', label: 'English', direction: 'ltr' as const },
            { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' as const },
          ],
          translations: { en: {}, fr: {} },
        },
      })

      // WHEN: a visitor picks Sunday and the brunch
      await page.goto('/forms/open-weekend')
      await pickDay(page, 'Sunday')
      const brunch = page.getByRole('radio', { name: 'Sunday brunch' })
      await brunch.check()

      // THEN: nothing has been announced yet
      await expect(page.getByRole('status').filter({ hasText: /choices/ })).toHaveCount(0)

      // WHEN: the visitor changes the day to Saturday
      await pickDay(page, 'Saturday')

      // THEN: the brunch is withdrawn and unchosen, and the form would not send it
      await expect(brunch).toBeHidden()
      expect(
        await page
          .locator('form')
          .first()
          .evaluate((form) => new FormData(form as HTMLFormElement).get('lunch'))
      ).toBeNull()

      // THEN: a polite status of the lunch says its choices changed, while the focus stays on the day
      await expect(
        page.getByRole('status').filter({ hasText: 'The choices for Lunch changed' })
      ).toBeVisible()
      await expect(page.getByRole('radio', { name: 'Saturday', exact: true })).toBeFocused()

      // WHEN: the visitor goes back to Sunday
      await pickDay(page, 'Sunday')

      // THEN: the brunch is offered again, unchosen
      await expect(brunch).toBeVisible()
      await expect(brunch).not.toBeChecked()

      // WHEN: the same is done on the French page
      await page.goto('/forms/open-weekend?lang=fr')
      await pickDay(page, 'Sunday')
      await page.getByRole('radio', { name: 'Sunday brunch' }).check()
      await pickDay(page, 'Saturday')

      // THEN: the status speaks French
      await expect(
        page.getByRole('status').filter({ hasText: 'Les choix de Lunch ont changé' })
      ).toBeVisible()
    }
  )

  test(
    'APP-FORMS-531: a submitted answer naming an option whose condition does not hold is refused exactly as an option the field does not offer, a multi-choice answer carrying one whole, and nothing is stored',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: the open weekend whose bound pass offers the family pass on Sunday only
      await startServerWithSchema(
        weekendApp('options-refused-app', [
          dayQuestion,
          workshopQuestion,
          extrasQuestion,
          {
            kind: 'table-field' as const,
            column: 'pass',
            label: 'Pass',
            options: [{ value: 'day' }, { value: 'family', visibleWhen: onSunday }],
          },
        ])
      )

      // WHEN: a client sends a Sunday visit to a Saturday workshop
      const saturdayWorkshop = await postSignup(request, {
        email: 'tom.becker@example.org',
        day: 'sunday',
        workshop: 'bread',
      })

      // AND: a workshop the field does not offer at all
      const unknown = await postSignup(request, {
        email: 'tom.becker@example.org',
        day: 'sunday',
        workshop: 'sushi',
      })

      // THEN: both are refused alike, naming the workshop with the same words
      expect(saturdayWorkshop.status()).toBe(400)
      expect(unknown.status()).toBe(400)
      expect(await saturdayWorkshop.json()).toEqual(await unknown.json())

      // WHEN: a Sunday visit asks for an apron and the Saturday cellar visit
      const extras = await postSignup(request, {
        email: 'tom.becker@example.org',
        day: 'sunday',
        extras: ['apron', 'cellar'],
      })

      // THEN: refused whole, naming the extras
      expect(extras.status()).toBe(400)
      expect((await extras.json()).fieldErrors).toEqual([
        { name: 'extras', message: expect.any(String) },
      ])

      // WHEN: a Saturday visit takes the family pass, offered on Sunday only
      const family = await postSignup(request, {
        email: 'tom.becker@example.org',
        day: 'saturday',
        pass: 'family',
      })

      // THEN: refused, naming the pass
      expect(family.status()).toBe(400)
      expect((await family.json()).fieldErrors).toEqual([
        { name: 'pass', message: expect.any(String) },
      ])

      // THEN: nothing was stored
      expect((await executeQuery('SELECT id FROM weekend_signups')).rows).toHaveLength(0)

      // WHEN (control): a Sunday visit takes the cheese workshop, an apron and the family pass
      const right = await postSignup(request, {
        email: 'tom.becker@example.org',
        day: 'sunday',
        workshop: 'cheese',
        extras: ['apron'],
        pass: 'family',
      })

      // THEN: it is stored
      expect(right.status()).toBe(201)
      expect((await executeQuery('SELECT pass FROM weekend_signups')).rows).toEqual([
        { pass: 'family' },
      ])
    }
  )

  test(
    'APP-FORMS-532: an edit keeps an option still offered, a resumed draft and a page drawn again after a refused post without JavaScript list the options of their answers, and an earlier step narrows a later one',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, request, browser, executeQuery, mailpit }) => {
      // GIVEN: the open weekend with an edit window and save and continue later, the workshop required
      await startServerWithSchema(
        weekendApp(
          'options-return-app',
          // (the day is read from the link, so a page without scripts is served for Sunday)
          [
            { ...dayQuestion, defaultValue: '$query.day' },
            { ...workshopQuestion, required: true },
            lunchQuestion,
          ],
          {
            editAfterSubmit: { window: '48h' },
            saveAndResume: { enabled: true },
          }
        )
      )

      // WHEN: a Sunday sign-up to the cheese workshop is sent, and its edit link opened
      const sent = await postSignup(request, {
        email: 'clara.vidal@example.org',
        day: 'sunday',
        workshop: 'cheese',
        lunch: 'brunch',
      })
      expect(sent.status()).toBe(201)
      const { editUrl } = (await sent.json()) as { readonly editUrl: string }
      await page.goto(editUrl)

      // THEN: the edit offers the Sunday options, the brunch chosen
      expect(await offeredValues(choiceTrigger(page, 'workshop'))).toEqual(['cheese', 'tasting'])
      await expect(page.getByRole('radio', { name: 'Sunday brunch' })).toBeChecked()

      // WHEN: the edit is saved unchanged
      const saved = page.waitForResponse(
        (response) =>
          response.url().includes('/api/forms/open-weekend/submissions/edit/') &&
          response.request().method() !== 'GET'
      )
      await page.getByRole('button', { name: 'Sign me up' }).click()
      expect((await saved).ok()).toBe(true)

      // THEN: the answers are kept
      expect(
        (await findSubmissionsByFormName(executeQuery, 'open-weekend'))[0]?.data
      ).toMatchObject({
        workshop: 'cheese',
        lunch: 'brunch',
      })

      // WHEN: a visitor picks Sunday and the brunch, and saves the sign-up for later
      await page.goto('/forms/open-weekend')
      await pickDay(page, 'Sunday')
      await page.getByRole('radio', { name: 'Sunday brunch' }).check()
      const address = mailpit.email('emil.sorensen')
      await page.getByRole('button', { name: 'Save and continue later' }).click()
      await page.getByLabel('Your email address').fill(address)
      await page.getByRole('button', { name: 'Send me the link' }).click()
      const mail = await mailpit.waitForEmail((email) => email.To[0]?.Address === address)
      const href = extractUrlFromEmail(mail.HTML, /\/forms\/open-weekend\?resume=/)
      expect(href).not.toBeNull()
      const link = new URL((href ?? '').replaceAll('&amp;', '&'))
      await page.context().clearCookies()
      await page.goto(`${link.pathname}${link.search}`)

      // THEN: the resumed draft offers the brunch, chosen
      await expect(page.getByRole('radio', { name: 'Sunday brunch' })).toBeChecked()

      // WHEN: a visitor without scripts picks Sunday and the brunch on the page placing the form, and leaves the workshop out
      const noScript = await browser.newContext({
        baseURL: new URL(page.url()).origin,
        javaScriptEnabled: false,
      })
      const still = await noScript.newPage()
      await still.goto('/weekend?day=sunday')
      await still
        .getByRole('textbox', { name: 'Email', exact: true })
        .fill('arjun.mehta@example.org')
      await still.getByRole('radio', { name: 'Sunday brunch' }).check()
      // (the browser's own required check is set aside, so the server's refusal is what is read)
      await still
        .locator('form[data-form-name="open-weekend"]')
        .evaluate((form) => form.setAttribute('novalidate', ''))
      const refused = still.waitForResponse(
        (response) =>
          response.url().includes('/api/forms/open-weekend/submissions') &&
          response.request().method() === 'POST'
      )
      await still.getByRole('button', { name: 'Sign me up' }).click()

      // THEN: refused, and the page drawn again offers the brunch, chosen as posted
      expect((await refused).status()).toBe(400)
      await expect(still.getByRole('radio', { name: 'Sunday brunch' })).toBeVisible()
      await expect(still.getByRole('radio', { name: 'Sunday brunch' })).toBeChecked()
      await noScript.close()

      // GIVEN: the sign-up in two steps, the day first and the lunch second
      await startServerWithSchema(
        weekendApp('options-steps-app', [dayQuestion, lunchQuestion], {
          layout: 'multi-step' as const,
          steps: [
            { id: 'when', title: 'When', fields: ['email', 'day'] },
            { id: 'eat', title: 'Lunch', fields: ['lunch'] },
          ],
        })
      )

      // WHEN: a visitor picks Saturday on the first step and moves on
      await page.goto('/forms/open-weekend')
      await page.getByLabel('Email').fill('maya.levi@example.org')
      await pickDay(page, 'Saturday')
      await page.getByRole('button', { name: 'Next' }).click()

      // THEN: the second step offers the picnic and not the brunch
      await expect(page.getByRole('radio', { name: 'Picnic basket' })).toBeVisible()
      await expect(page.getByRole('radio', { name: 'Sunday brunch' })).toBeHidden()
    }
  )

  test(
    "APP-FORMS-533: an option condition reading a field the form lacks or the question itself, or set on a ranking's option, is refused when the config is validated, naming the form, the field and the name",
    { tag: ['@spec', '@domain:forms'] },
    async () => {
      // GIVEN: a version of the config whose workshop option reads a field the form does not have
      // WHEN: it is validated
      // THEN: refused, naming the form, the field and the name
      await expectValidateRefuses(
        weekendApp('options-refused-config-app', [
          dayQuestion,
          {
            ...workshopQuestion,
            options: [
              {
                value: 'bread',
                visibleWhen: { field: 'weekday', operator: 'eq', value: 'saturday' },
              },
            ],
          },
        ]),
        ['open-weekend', 'workshop', 'weekday']
      )

      // GIVEN: a version of the config whose workshop option reads the workshop itself
      // WHEN: it is validated
      // THEN: refused, naming it
      await expectValidateRefuses(
        weekendApp('options-refused-config-app', [
          dayQuestion,
          {
            ...workshopQuestion,
            options: [
              { value: 'bread' },
              {
                value: 'pasta',
                visibleWhen: { field: 'workshop', operator: 'eq', value: 'bread' },
              },
            ],
          },
        ]),
        ['open-weekend', 'workshop']
      )

      // GIVEN: a version of the config ranking the workshops, one of them offered on Saturday only
      // WHEN: it is validated
      // THEN: refused, naming the form and the ranking
      await expectValidateRefuses(
        weekendApp('options-refused-config-app', [
          dayQuestion,
          {
            kind: 'standalone' as const,
            name: 'preference',
            label: 'Rank the workshops',
            inputType: 'ranking' as const,
            options: [
              { value: 'bread', visibleWhen: onSaturday },
              { value: 'cheese' },
              { value: 'tasting' },
            ],
          },
        ]),
        ['open-weekend', 'preference']
      )

      // THEN (control): the workshops following the day validate
      await expectValidateAccepts(
        weekendApp('options-accepted-config-app', [dayQuestion, workshopQuestion])
      )
    }
  )

  test(
    'APP-FORMS-548: on a one-question form an option withdrawn by its condition is not offered, on a radio and a checklist, and a chosen one is unchosen when a later answer withdraws it',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the open weekend asked one question at a time: the day, then the lunch and the extras that follow it
      await startServerWithSchema(
        weekendApp('options-one-question-app', [dayQuestion, lunchQuestion, extrasQuestion], {
          layout: 'one-question' as const,
        })
      )
      const previous = () => page.getByRole('button', { name: /previous/i }).click()
      const brunch = page.getByRole('radio', { name: 'Sunday brunch' })
      const picnic = page.getByRole('radio', { name: 'Picnic basket' })
      const cellar = page.getByRole('checkbox', { name: 'Cellar visit' })
      const apron = page.getByRole('checkbox', { name: 'An apron to keep' })
      // (a withdrawn option leaves the accessibility tree, so its state is read off the input)
      const brunchInput = page.locator('input[name="lunch"][value="brunch"]')
      const cellarInput = page.locator('input[name="extras"][value="cellar"]')

      // WHEN: a visitor answers the email and picks Sunday, which moves on to the lunch
      await page.goto('/forms/open-weekend')
      await page.getByRole('textbox', { name: 'Email' }).fill('lucia.ferrari@example.org')
      await page.keyboard.press('Enter')
      await pickDay(page, 'Sunday')

      // THEN: the brunch is offered, and the visitor chooses it, which moves on to the extras
      await expect(brunch).toBeVisible()
      await brunch.check()

      // THEN: on the extras, the Saturday cellar visit is not offered
      await expect(apron).toBeVisible()
      await expect(cellar).toBeHidden()

      // WHEN: the visitor goes back to the day and changes it to Saturday
      await previous()
      await previous()
      await pickDay(page, 'Saturday')

      // THEN: the lunch no longer offers the brunch, and it is not chosen
      await expect(picnic).toBeVisible()
      await expect(brunch).toBeHidden()
      await expect(brunchInput).not.toBeChecked()

      // WHEN: the visitor takes the picnic, which moves on to the extras
      await picnic.check()

      // THEN: the cellar visit is offered now, unticked, and the visitor ticks it
      await expect(cellar).toBeVisible()
      await expect(cellar).not.toBeChecked()
      await cellar.check()

      // WHEN: the visitor goes back, changes the day to Sunday and takes the brunch
      await previous()
      await previous()
      await pickDay(page, 'Sunday')
      // (the brunch is offered again, unchosen, and choosing it moves on)
      await expect(brunch).toBeVisible()
      await expect(brunch).not.toBeChecked()
      await brunch.check()

      // THEN: the cellar visit is withdrawn and unticked
      await expect(apron).toBeVisible()
      await expect(cellar).toBeHidden()
      await expect(cellarInput).not.toBeChecked()
    }
  )

  test(
    'APP-FORMS-551: a standalone select, multi-select or radio question with options refuses a posted value outside its options with the option-subset refusal, whether or not an option has a visibleWhen, and nothing is stored',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: the open weekend asking a T-shirt size, a ticket and goodies, none of their options conditioned, beside the workshop that follows the day
      await startServerWithSchema(
        weekendApp('options-plain-refused-app', [
          dayQuestion,
          {
            kind: 'standalone' as const,
            name: 'tshirt',
            label: 'T-shirt size',
            inputType: 'select' as const,
            options: [
              { value: 's', label: 'Small' },
              { value: 'm', label: 'Medium' },
              { value: 'l', label: 'Large' },
            ],
          },
          {
            kind: 'standalone' as const,
            name: 'ticket',
            label: 'Ticket',
            inputType: 'radio' as const,
            options: [
              { value: 'one-day', label: 'One day' },
              { value: 'weekend', label: 'The whole weekend' },
            ],
          },
          {
            kind: 'standalone' as const,
            name: 'goodies',
            label: 'Goodies',
            inputType: 'multi-select' as const,
            options: [
              { value: 'apron', label: 'An apron' },
              { value: 'recipes', label: 'Printed recipes' },
            ],
          },
          workshopQuestion,
        ])
      )

      // WHEN: a client posts a size, a ticket and a goodie the questions do not offer
      const size = await postSignup(request, {
        email: 'hugo.lefevre@example.org',
        tshirt: 'zzz-not-an-option',
      })
      const ticket = await postSignup(request, {
        email: 'hugo.lefevre@example.org',
        ticket: 'vip',
      })
      const goodies = await postSignup(request, {
        email: 'hugo.lefevre@example.org',
        goodies: ['apron', 'free-dinner'],
      })

      // THEN: each is refused, naming its question, a multi-choice answer carrying one whole
      for (const [refused, name] of [
        [size, 'tshirt'],
        [ticket, 'ticket'],
        [goodies, 'goodies'],
      ] as const) {
        expect(refused.status()).toBe(400)
        expect((await refused.json()).fieldErrors).toEqual([{ name, message: expect.any(String) }])
      }

      // THEN: the refusal is the option-subset one, in the same words as a workshop the field does not offer
      const workshop = await postSignup(request, {
        email: 'hugo.lefevre@example.org',
        workshop: 'sushi',
      })
      const unknownWorkshop = await postSignup(request, {
        email: 'hugo.lefevre@example.org',
        workshop: 'zzz-not-an-option',
      })
      const workshopBody = await workshop.json()
      const sizeMessage = (
        (await size.json()) as {
          readonly fieldErrors: ReadonlyArray<{ readonly message: string }>
        }
      ).fieldErrors[0]?.message
      expect(workshop.status()).toBe(400)
      // (on one question, a withheld choice and an unknown one read word for word the same)
      expect(workshopBody).toEqual(await unknownWorkshop.json())
      // (across questions, the sentence is the same but for the question it names)
      expect(sentenceNaming(sizeMessage, ['T-shirt size', 'tshirt'])).toBe(
        sentenceNaming(workshopBody.fieldErrors[0]?.message, WORKSHOP_NAMES)
      )

      // THEN: nothing was stored
      expect(await findSubmissionsByFormName(executeQuery, 'open-weekend')).toHaveLength(0)

      // WHEN (control): a client posts answers the questions offer
      const right = await postSignup(request, {
        email: 'hugo.lefevre@example.org',
        tshirt: 'm',
        ticket: 'weekend',
        goodies: ['apron', 'recipes'],
      })

      // THEN: it is stored
      expect(right.status()).toBe(201)
      expect(
        (await findSubmissionsByFormName(executeQuery, 'open-weekend'))[0]?.data
      ).toMatchObject({ tshirt: 'm', ticket: 'weekend', goodies: ['apron', 'recipes'] })
    }
  )
})

// A standalone question whose choices are read from a table (APP-FORMS-627)

/** Programmes, two open and one closed, read by admins only; enrolments take a track among the open ones. */
const enrolmentApp = {
  name: 'enrol-app',
  tables: [
    {
      id: 1,
      name: 'programmes',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'code', type: 'single-line-text' as const },
        { id: 3, name: 'active', type: 'checkbox' as const },
      ],
      // The form publishes each programme's name and code to whoever opens it.
      permissions: {
        read: ['admin'],
        fields: [
          { field: 'name', read: 'all' as const },
          { field: 'code', read: 'all' as const },
        ],
      },
    },
    {
      id: 2,
      name: 'enrolments',
      fields: [
        { id: 1, name: 'student', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'track', type: 'single-line-text' as const },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
  forms: [
    {
      id: 1,
      name: 'enrol',
      title: 'Apply for a programme',
      // A standalone answer reaches a column only through the mapping.
      submitTo: { table: 'enrolments', mapping: { track: 'track' } },
      fields: [
        { kind: 'table-field' as const, column: 'student', label: 'Your name', required: true },
        {
          kind: 'standalone' as const,
          name: 'track',
          inputType: 'select' as const,
          label: 'Preferred track',
          optionsSource: {
            table: 'programmes',
            displayField: 'name',
            valueField: 'code',
            filter: [{ field: 'active', operator: 'eq' as const, value: true }],
            sort: [{ field: 'name', direction: 'asc' as const }],
          },
        },
      ],
    },
  ],
}

test.describe('US-FORMS-FIELDS-OPTION-SUBSET: choices read from a table hold the answer', () => {
  test(
    'APP-FORMS-627: a standalone question whose choices are read from a table refuses a value it did not offer, a filtered-out row exactly as a missing one, and nothing is stored',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: the application form, its track offered from the active programmes only
      await startServerWithSchema(enrolmentApp)
      await executeQuery(
        `INSERT INTO programmes (name, code, active) VALUES
          ('MSc Marketing', 'MSCM', true),
          ('Executive MBA', 'EMBA', true),
          ('Bachelor in Management', 'BBA', false)`
      )

      // WHEN: an application names the closed programme's code as its track
      const closed = await request.post('/api/forms/enrol/submissions', {
        data: { student: 'Yasmine Haddad', track: 'BBA' },
      })

      // THEN: it is refused, naming the track, and nothing is filed
      expect(closed.status()).toBe(400)
      const closedBody = await closed.text()
      expect(closedBody).toContain('track')
      expect(Number((await executeQuery('SELECT COUNT(*) AS n FROM enrolments')).rows[0]?.n)).toBe(
        0
      )

      // WHEN: an application names a code no programme holds
      const missing = await request.post('/api/forms/enrol/submissions', {
        data: { student: 'Yasmine Haddad', track: 'PHD' },
      })

      // THEN: it is refused with the very same answer, so the two cannot be told apart
      expect(missing.status()).toBe(400)
      expect((await missing.text()).replaceAll('PHD', 'BBA')).toBe(closedBody)
      expect(Number((await executeQuery('SELECT COUNT(*) AS n FROM enrolments')).rows[0]?.n)).toBe(
        0
      )

      // WHEN: an application names an active programme's code (positive control)
      const accepted = await request.post('/api/forms/enrol/submissions', {
        data: { student: 'Yasmine Haddad', track: 'EMBA' },
      })

      // THEN: it is accepted and filed with that track
      expect(accepted.status()).toBe(201)
      const filed = await executeQuery('SELECT student, track FROM enrolments')
      expect(filed.rows).toEqual([{ student: 'Yasmine Haddad', track: 'EMBA' }])
    }
  )
})
