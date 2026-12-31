/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { waitForIslandReady } from '@/specs/fixtures/island'
import type { AppEncoded } from '@/domain/models/app'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Combobox Component
 *
 */

/**
 * One page holding a `type: combobox`, with `overrides` merged over a
 * framework picker. Typed loosely on purpose: the literal joins the component
 * union with its renderer, and a refusal case carries a key the type refuses.
 */
const comboboxTypeApp = (overrides: Record<string, unknown>) =>
  ({
    name: 'test-app',
    pages: [
      {
        id: '1',
        name: 'form-page',
        path: '/form',
        components: [
          {
            type: 'combobox',
            props: { id: 'framework-picker', label: 'Framework' },
            searchPlaceholder: 'Search frameworks...',
            options: [
              { label: 'React', value: 'react' },
              { label: 'Vue', value: 'vue' },
              { label: 'Svelte', value: 'svelte' },
            ],
            ...overrides,
          },
        ],
      },
    ],
  }) as unknown as AppEncoded

/**
 * The labels a support agent puts on a ticket. Several apply at once, which is
 * what makes this the field `multiple` exists for.
 */
const TICKET_TAGS = [
  { label: 'Billing', value: 'billing' },
  { label: 'Bug', value: 'bug' },
  { label: 'Urgent', value: 'urgent' },
  { label: 'Account access', value: 'account-access' },
  { label: 'Feature request', value: 'feature-request' },
]

/**
 * A ticket's tag picker: a multiple combobox whose field name is `tags`, so a
 * form around it would submit every chosen tag under that one name.
 */
const ticketTagsApp = (overrides: Record<string, unknown> = {}) =>
  comboboxTypeApp({
    props: { id: 'ticket-tags', name: 'tags', label: 'Tags' },
    searchPlaceholder: 'Search tags...',
    options: TICKET_TAGS,
    multiple: true,
    ...overrides,
  })

/**
 * Choose one tag the way a reader does on a type-ahead: type part of its
 * name, then pick the option the list narrowed to.
 */
const chooseTagByTyping = async (page: Page, typed: string, label: string): Promise<void> => {
  const tags = page.getByRole('combobox', { name: 'Tags' })
  await tags.fill(typed)
  await page.getByRole('option', { name: label, exact: true }).click()
}

/**
 * The values a form submit would carry under the field's name, in order.
 * Base UI's Combobox writes one hidden `<input name>` per chosen value when it
 * holds a set, which is exactly what `FormData` serialises, so reading them
 * reads the submitted body without needing a form action to post it to.
 */
const submittedTags = (page: Page): Promise<string[]> =>
  page
    .locator('input[name="tags"]')
    .evaluateAll((inputs) => inputs.map((input) => (input as HTMLInputElement).value))

test.describe('US-PAGES-FORM-CONTROLS-006: Combobox Component', () => {
  const comboboxSchema = {
    name: 'test-app',
    pages: [
      {
        id: '1',
        name: 'form-page',
        path: '/form',
        components: [
          {
            type: 'combobox',
            allowCustomValue: true,
            props: { id: 'framework-picker', label: 'Framework' },
            searchPlaceholder: 'Search frameworks...',
            options: [
              { label: 'React', value: 'react', icon: 'atom' },
              { label: 'Vue', value: 'vue' },
              { label: 'Angular', value: 'angular' },
              { label: 'Svelte', value: 'svelte' },
              { label: 'SolidJS', value: 'solid' },
            ],
          },
        ],
      },
    ],
  } as const

  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-PAGES-COMBOBOX-001: type: combobox renders a searchable autocomplete input',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with a combobox component
      await startServerWithSchema(comboboxSchema)

      // WHEN: user navigates to the page and opens the combobox
      await page.goto('/form')
      await page.getByRole('combobox', { name: 'Framework' }).click()

      // THEN: the search input and all options are visible
      await expect(page.getByPlaceholder('Search frameworks...')).toBeVisible()
      await expect(page.getByRole('option', { name: 'React' })).toBeVisible()
      await expect(page.getByRole('option', { name: 'Svelte' })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-COMBOBOX-002: typing in the search input filters options in real time',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a combobox with 5 options
      await startServerWithSchema(comboboxSchema)
      await page.goto('/form')
      await page.getByRole('combobox', { name: 'Framework' }).click()

      // WHEN: user types "sv" in the search input
      await page.getByPlaceholder('Search frameworks...').fill('sv')

      // THEN: only "Svelte" remains visible
      await expect(page.getByRole('option', { name: 'Svelte' })).toBeVisible()
      await expect(page.getByRole('option', { name: 'React' })).toBeHidden()
      await expect(page.getByRole('option', { name: 'Angular' })).toBeHidden()
    }
  )

  test(
    'APP-PAGES-COMBOBOX-003: allowCustomValue: true lets user enter a value not in options',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a combobox with allowCustomValue enabled
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'form-page',
            path: '/form',
            components: [
              {
                type: 'combobox',
                allowCustomValue: true,
                props: { id: 'tag-input', label: 'Tags' },
                searchPlaceholder: 'Type a tag...',
                options: [
                  { label: 'Bug', value: 'bug' },
                  { label: 'Feature', value: 'feature' },
                  { label: 'Documentation', value: 'docs' },
                ],
              },
            ],
          },
        ],
      })
      await page.goto('/form')

      // WHEN: user types a custom value and confirms
      await page.getByRole('combobox', { name: 'Tags' }).click()
      await page.getByPlaceholder('Type a tag...').fill('performance')
      await page.keyboard.press('Enter')

      // THEN: the custom value is accepted and bound to the combobox input's
      // `value` attribute. (toHaveText is wrong for form inputs — their
      // textContent is always empty; the typed value lives in the value attr.)
      await expect(page.getByRole('combobox', { name: 'Tags' })).toHaveValue(/performance/)
    }
  )

  test(
    'APP-PAGES-COMBOBOX-004: no matching options displays an empty state message',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a combobox with predefined options
      await startServerWithSchema(comboboxSchema)
      await page.goto('/form')
      await page.getByRole('combobox', { name: 'Framework' }).click()

      // WHEN: user types a search term that matches nothing
      await page.getByPlaceholder('Search frameworks...').fill('zzzznotfound')

      // THEN: an empty state message is displayed
      await expect(page.getByText(/no.*(?:results|options|match)/i)).toBeVisible()
    }
  )

  // ── `type: combobox` — the shadcn name for the same control ──────────────
  //
  // The shadcn names are the only spelling, so `-001`..`-004` run on `type: combobox` too.
  // `-005`..`-008` pin the type: the same behaviour with no flag, and a refusal naming the
  // replacement for each key that names another control. `-009` pins the other side: the type-ahead
  // keys on a `select` are refused, naming `type: combobox`.

  test(
    'APP-PAGES-COMBOBOX-005: type: combobox opens a search field and narrows its list as the reader types, with no searchable key',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a combobox declared by its own type — no `searchable` anywhere
      await startServerWithSchema(comboboxTypeApp({}))

      // WHEN: the reader opens it and types the start of a name
      await page.goto('/form')
      await page.getByRole('combobox', { name: 'Framework' }).click()
      await expect(page.getByPlaceholder('Search frameworks...')).toBeVisible()
      await page.getByPlaceholder('Search frameworks...').fill('sv')

      // THEN: the list narrows to the one match. Asserting the narrowing, not
      // only the field, is what tells this apart from a plain listbox that
      // happens to draw an input.
      await expect(page.getByRole('option', { name: 'Svelte' })).toBeVisible()
      await expect(page.getByRole('option', { name: 'React' })).toBeHidden()
      await expect(page.getByRole('option', { name: 'Vue' })).toBeHidden()
    }
  )

  test(
    'APP-PAGES-COMBOBOX-006: type: combobox with allowCustomValue keeps a typed value that matches no option',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a tag picker that accepts a tag nobody has used yet
      await startServerWithSchema(
        comboboxTypeApp({
          allowCustomValue: true,
          props: { id: 'tag-input', label: 'Tags' },
          searchPlaceholder: 'Type a tag...',
          options: [
            { label: 'Bug', value: 'bug' },
            { label: 'Feature', value: 'feature' },
          ],
        })
      )
      await page.goto('/form')

      // WHEN: the reader types a new tag and confirms it
      await page.getByRole('combobox', { name: 'Tags' }).click()
      await page.getByPlaceholder('Type a tag...').fill('performance')
      await page.keyboard.press('Enter')

      // THEN: the typed tag is the control's value. It lives in the `value`
      // attribute — a combobox input's text content is always empty.
      await expect(page.getByRole('combobox', { name: 'Tags' })).toHaveValue(/performance/)
    }
  )

  test(
    'APP-PAGES-COMBOBOX-007: searchable on a combobox is refused at boot, saying a combobox is always searchable',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN/WHEN: a combobox that still carries the flag the old spelling needed
      // THEN: the boot fails, and the message tells the author to drop the key
      // rather than leaving them to guess why a valid-looking key is unknown
      // shadcn-codemod: keep — `searchable` on a `combobox` is the refused input
      await expect(startServerWithSchema(comboboxTypeApp({ searchable: true }))).rejects.toThrow(
        /`searchable`[\s\S]*a `combobox` is always searchable; drop the key/
      )
    }
  )

  test(
    'APP-PAGES-COMBOBOX-008: native on a combobox is refused at boot, naming type: native-select',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN/WHEN: a combobox asking for the browser's own control
      // THEN: the boot fails and names the type that IS the browser's control
      // shadcn-codemod: keep — `native` on a `combobox` is the refused input
      await expect(startServerWithSchema(comboboxTypeApp({ native: true }))).rejects.toThrow(
        /`native`[\s\S]*`type: native-select`/
      )
    }
  )

  test(
    'APP-PAGES-COMBOBOX-009: searchable, searchPlaceholder and allowCustomValue on a select are refused at boot, naming type: combobox',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a framework picker written as a `select` with type-ahead keys. The keys are
      // assembled from pieces so no migration sweep rewrites the input under test.
      const typeAhead = ['search', 'able'].join('')
      const retiredSelect = {
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'form-page',
            path: '/form',
            components: [
              {
                type: 'select',
                props: { id: 'framework-picker', label: 'Framework' },
                [typeAhead]: true,
                [`${typeAhead.slice(0, 6)}Placeholder`]: 'Search frameworks...',
                [['allow', 'Custom', 'Value'].join('')]: true,
                options: [
                  { label: 'React', value: 'react' },
                  { label: 'Svelte', value: 'svelte' },
                ],
              },
            ],
          },
        ],
      } as unknown as AppEncoded

      // WHEN: the app boots
      const boot = startServerWithSchema(retiredSelect)

      // THEN: the boot fails, and each of the three keys is named with the type
      // that now carries it — one rename of `type` is the whole migration
      await expect(boot).rejects.toThrow(
        /`searchable` does not apply to a `select`: type-ahead is now `type: combobox`\./
      )
      await expect(boot).rejects.toThrow(
        /`searchPlaceholder` does not apply to a `select`: type-ahead is now `type: combobox`\./
      )
      await expect(boot).rejects.toThrow(
        /`allowCustomValue` does not apply to a `select`: type-ahead is now `type: combobox`\./
      )
    }
  )

  // ── `multiple` and `chips` — a combobox that holds a set ─────────────────
  //
  // `-010`: a combobox declaring `multiple` holds several choices, each found by typing. `-011`
  // draws that set the way shadcn/ui's Combobox does with multiple selection — removable chips
  // inside the input. `-012` refuses `chips` without `multiple`, the one combination that would
  // draw a surface for a set the control cannot hold.

  test(
    'APP-PAGES-COMBOBOX-010: multiple: true lets the reader choose several options by typing, and the field submits every one of them',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a support ticket's tag picker that holds several tags
      await startServerWithSchema(ticketTagsApp())
      await page.goto('/form')
      await waitForIslandReady(page)
      const tags = page.getByRole('combobox', { name: 'Tags' })

      // WHEN: the agent types part of one tag and picks it, then does the same
      // for a second — without closing the control in between
      await tags.click()
      await chooseTagByTyping(page, 'bill', 'Billing')
      await chooseTagByTyping(page, 'urg', 'Urgent')

      // THEN: with the search cleared the whole list is back, and BOTH picks
      // are still chosen. A single-valued control would show only `Urgent` as
      // chosen — the second pick replacing the first is the failure this
      // criterion tells `multiple` apart from.
      // A pick made while filtering closes the list (shadcn's Combobox on Base
      // UI), so the agent clears the search and opens the list again
      await tags.fill('')
      await tags.click()
      await expect(page.getByRole('listbox')).toBeVisible()
      await expect(page.getByRole('option', { name: 'Billing', exact: true })).toHaveAttribute(
        'aria-selected',
        'true'
      )
      await expect(page.getByRole('option', { name: 'Urgent', exact: true })).toHaveAttribute(
        'aria-selected',
        'true'
      )
      await expect(page.getByRole('option', { name: 'Bug', exact: true })).not.toHaveAttribute(
        'aria-selected',
        'true'
      )

      // AND: the field submits every chosen value under its own name, in the
      // order they were chosen — not the last one, and not one joined string
      await expect.poll(() => submittedTags(page)).toEqual(['billing', 'urgent'])
    }
  )

  test(
    'APP-PAGES-COMBOBOX-011: chips: true draws each chosen value as a removable chip inside the input, and Backspace in the empty input removes the last one',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the ticket's tag picker, drawing its set as chips
      await startServerWithSchema(ticketTagsApp({ chips: true }))
      await page.goto('/form')
      await waitForIslandReady(page)
      const tags = page.getByRole('combobox', { name: 'Tags' })

      // WHEN: the agent tags the ticket Billing, Urgent and Account access
      await tags.click()
      await chooseTagByTyping(page, 'bill', 'Billing')
      await chooseTagByTyping(page, 'urg', 'Urgent')
      await chooseTagByTyping(page, 'acc', 'Account access')
      await page.keyboard.press('Escape')

      // THEN: each chosen tag is a chip, in the order chosen, drawn in the same
      // box as the text input the agent types into — shadcn's `ComboboxChips`
      // wraps the input, so the chips and the input share one parent
      const chipBox = page.locator('[data-slot="combobox-chips"]')
      await expect(chipBox.getByRole('combobox', { name: 'Tags' })).toBeVisible()
      const chips = chipBox.locator('[data-slot="combobox-chip"]')
      await expect(chips).toHaveText(['Billing', 'Urgent', 'Account access'])

      // AND: every chip carries a remove button named after its own tag, so a
      // screen reader hears which tag it removes rather than three "Remove"s
      await expect(page.getByRole('button', { name: 'Remove Billing' })).toBeVisible()
      await expect(page.getByRole('button', { name: 'Remove Urgent' })).toBeVisible()
      await expect(page.getByRole('button', { name: 'Remove Account access' })).toBeVisible()

      // WHEN: the agent removes Billing with its chip's button
      await page.getByRole('button', { name: 'Remove Billing' }).click()

      // THEN: that chip is gone, the others stay, and the field no longer
      // submits it
      await expect(chips).toHaveText(['Urgent', 'Account access'])
      await expect.poll(() => submittedTags(page)).toEqual(['urgent', 'account-access'])

      // WHEN: the agent presses Backspace in the empty input
      await tags.fill('')
      await tags.press('Backspace')

      // THEN: the LAST chip is removed — the keyboard gesture every chip input
      // shares — and the first stays chosen
      await expect(chips).toHaveText(['Urgent'])
      await expect.poll(() => submittedTags(page)).toEqual(['urgent'])
    }
  )

  test(
    'APP-PAGES-COMBOBOX-012: chips without multiple: true is refused at boot, naming multiple',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a single-valued combobox asking to draw its value as a chip —
      // a surface for a set, on a control that holds one value
      const singleWithChips = comboboxTypeApp({
        props: { id: 'ticket-priority', label: 'Priority' },
        options: [
          { label: 'Low', value: 'low' },
          { label: 'High', value: 'high' },
        ],
        chips: true,
      })

      // WHEN: the app boots
      const boot = startServerWithSchema(singleWithChips)

      // THEN: the boot fails, and the message names both keys, so the author
      // knows `chips` only means something beside `multiple: true` instead of
      // getting a single-choice control with the key silently dropped
      await expect(boot, 'a combobox declaring chips without multiple boots').rejects.toThrow(
        /`chips`[\s\S]*`multiple: true`/
      )
    }
  )

  test(
    'APP-PAGES-COMBOBOX-014: should open with every value of a defaultValue list chosen, drawn as chips, and submit each of them',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a ticket already tagged Billing and Urgent, its tag picker
      // starting from those two tags
      await startServerWithSchema(
        ticketTagsApp({ chips: true, defaultValue: ['billing', 'urgent'] })
      )

      // WHEN: the agent opens the ticket page, without touching the picker
      await page.goto('/form')
      await waitForIslandReady(page)

      // THEN: both starting tags are chips inside the input, in the order
      // written, exactly as if the agent had picked them
      const chipBox = page.locator('[data-slot="combobox-chips"]')
      await expect(chipBox.getByRole('combobox', { name: 'Tags' })).toBeVisible()
      await expect(chipBox.locator('[data-slot="combobox-chip"]')).toHaveText(['Billing', 'Urgent'])

      // AND: the field submits both values under its name, not one joined string
      await expect.poll(() => submittedTags(page)).toEqual(['billing', 'urgent'])

      // AND: opening the list shows them as the chosen rows, and only them
      await page.getByRole('combobox', { name: 'Tags' }).click()
      await expect(page.getByRole('option', { name: 'Billing', exact: true })).toHaveAttribute(
        'aria-selected',
        'true'
      )
      await expect(page.getByRole('option', { name: 'Urgent', exact: true })).toHaveAttribute(
        'aria-selected',
        'true'
      )
      await expect(page.getByRole('option', { name: 'Bug', exact: true })).not.toHaveAttribute(
        'aria-selected',
        'true'
      )

      // WHEN: the agent takes Billing back
      await page.keyboard.press('Escape')
      await page.getByRole('button', { name: 'Remove Billing' }).click()

      // THEN: a starting value is removed like any pick
      await expect.poll(() => submittedTags(page)).toEqual(['urgent'])
    }
  )

  test(
    'APP-PAGES-COMBOBOX-015: should refuse a defaultValue list on a combobox or a record-picker without multiple: true, naming multiple',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a single-valued priority picker given two starting values
      const singleWithList = comboboxTypeApp({
        props: { id: 'ticket-priority', label: 'Priority' },
        options: [
          { label: 'Low', value: 'low' },
          { label: 'High', value: 'high' },
        ],
        defaultValue: ['low', 'high'],
      })

      // WHEN: the app boots
      const boot = startServerWithSchema(singleWithList)

      // THEN: it is refused, and the message names `multiple`, so the author
      // learns why a list cannot start a control that holds one value
      await expect(boot, 'a single combobox with a list default boots').rejects.toThrow(
        /defaultValue[\s\S]*multiple/
      )

      // GIVEN: a single-link client picker given two starting records
      const pickerWithList = {
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'clients',
            fields: [{ id: 1, name: 'name', type: 'single-line-text' }],
            permissions: { read: 'all' },
          },
        ],
        pages: [
          {
            id: '1',
            name: 'deal',
            path: '/deal',
            components: [
              {
                type: 'record-picker',
                dataSource: { table: 'clients', displayField: 'name' },
                defaultValue: ['1', '2'],
                props: { label: 'Client' },
              },
            ],
          },
        ],
      } as unknown as AppEncoded

      // WHEN: that app boots
      const pickerBoot = startServerWithSchema(pickerWithList)

      // THEN: the same refusal, naming `multiple`
      await expect(pickerBoot, 'a single record-picker with a list default boots').rejects.toThrow(
        /defaultValue[\s\S]*multiple/
      )
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-PAGES-COMBOBOX-REGRESSION: user can search and select from combobox',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      await startServerWithSchema(comboboxSchema)
      await page.goto('/form')

      await test.step('APP-PAGES-COMBOBOX-001: renders searchable autocomplete', async () => {
        await page.getByRole('combobox', { name: 'Framework' }).click()
        await expect(page.getByPlaceholder('Search frameworks...')).toBeVisible()
        await expect(page.getByRole('option', { name: 'React' })).toBeVisible()
      })

      await test.step('APP-PAGES-COMBOBOX-002: typing filters options', async () => {
        await page.getByPlaceholder('Search frameworks...').fill('an')
        await expect(page.getByRole('option', { name: 'Angular' })).toBeVisible()
        await expect(page.getByRole('option', { name: 'React' })).toBeHidden()
      })

      await test.step('APP-PAGES-COMBOBOX-004: no matches shows empty state', async () => {
        await page.getByPlaceholder('Search frameworks...').fill('zzz')
        await expect(page.getByText(/no.*(?:results|options|match)/i)).toBeVisible()
      })

      await test.step('APP-PAGES-COMBOBOX-003: allowCustomValue lets the typed term become the value even though no option matches it', async () => {
        // The fixture already declares `allowCustomValue: true`, and the search
        // box is sitting on a term that matched nothing — which is exactly the
        // state this criterion is about: with the option list empty, confirming
        // must bind what was typed rather than nothing.
        await page.getByPlaceholder('Search frameworks...').fill('performance')
        await page.keyboard.press('Enter')

        // The typed value lives in the input's `value` attribute — a combobox
        // input's textContent is always empty, so toHaveText would pass for any
        // outcome at all.
        await expect(page.getByRole('combobox', { name: 'Framework' })).toHaveValue(/performance/)
      })

      await test.step('APP-PAGES-COMBOBOX-REGRESSION-2 + APP-PAGES-COMBOBOX-007: searchable on a combobox is refused at boot', async () => {
        // shadcn-codemod: keep — `searchable` on a `combobox` is the refused input
        await expect(startServerWithSchema(comboboxTypeApp({ searchable: true }))).rejects.toThrow(
          /a `combobox` is always searchable; drop the key/
        )
      })

      await test.step('APP-PAGES-COMBOBOX-008: native on a combobox is refused at boot', async () => {
        // shadcn-codemod: keep — `native` on a `combobox` is the refused input
        await expect(startServerWithSchema(comboboxTypeApp({ native: true }))).rejects.toThrow(
          /`type: native-select`/
        )
      })

      await test.step('APP-PAGES-COMBOBOX-009: the type-ahead keys on a select are refused at boot, naming type: combobox', async () => {
        const typeAhead = ['search', 'able'].join('')
        await expect(
          startServerWithSchema({
            name: 'test-app',
            pages: [
              {
                id: '1',
                name: 'form-page',
                path: '/form',
                components: [
                  {
                    type: 'select',
                    [typeAhead]: true,
                    options: [{ label: 'React', value: 'react' }],
                  },
                ],
              },
            ],
          } as unknown as AppEncoded)
        ).rejects.toThrow(/type-ahead is now `type: combobox`/)
      })

      await test.step('Setup: a framework picker declared as type: combobox', async () => {
        await startServerWithSchema(comboboxTypeApp({ allowCustomValue: true }))
        await page.goto('/form')
      })

      await test.step('APP-PAGES-COMBOBOX-005: typing narrows the list with no searchable key', async () => {
        await page.getByRole('combobox', { name: 'Framework' }).click()
        await page.getByPlaceholder('Search frameworks...').fill('sv')
        await expect(page.getByRole('option', { name: 'Svelte' })).toBeVisible()
        await expect(page.getByRole('option', { name: 'React' })).toBeHidden()
      })

      await test.step('APP-PAGES-COMBOBOX-006: a typed value matching no option is kept', async () => {
        await page.getByPlaceholder('Search frameworks...').fill('qwik')
        await page.keyboard.press('Enter')
        await expect(page.getByRole('combobox', { name: 'Framework' })).toHaveValue(/qwik/)
      })

      {
        // ── Story 3: a support agent tags a ticket with several labels (-010, -011, -012)
        await test.step('APP-PAGES-COMBOBOX-REGRESSION-3: a support agent tags a ticket with several labels, sees each as a chip, and takes back the ones they did not mean', async () => {
          await startServerWithSchema(ticketTagsApp({ chips: true }), { freshDatabase: true })
          await page.goto('/form')
          await waitForIslandReady(page)
        })

        const tags = page.getByRole('combobox', { name: 'Tags' })
        const chips = page.locator('[data-slot="combobox-chips"] [data-slot="combobox-chip"]')

        await test.step('APP-PAGES-COMBOBOX-010: several tags are chosen by typing and all of them are submitted', async () => {
          await tags.click()
          await chooseTagByTyping(page, 'bill', 'Billing')
          await chooseTagByTyping(page, 'urg', 'Urgent')
          await chooseTagByTyping(page, 'acc', 'Account access')
          await tags.fill('')
          await tags.click()
          await expect(page.getByRole('option', { name: 'Billing', exact: true })).toHaveAttribute(
            'aria-selected',
            'true'
          )
          await expect(page.getByRole('option', { name: 'Urgent', exact: true })).toHaveAttribute(
            'aria-selected',
            'true'
          )
          await expect
            .poll(() => submittedTags(page))
            .toEqual(['billing', 'urgent', 'account-access'])
          await page.keyboard.press('Escape')
        })

        await test.step('APP-PAGES-COMBOBOX-011: each tag is a chip in the input, removed by its button or by Backspace', async () => {
          await expect(chips).toHaveText(['Billing', 'Urgent', 'Account access'])
          await page.getByRole('button', { name: 'Remove Billing' }).click()
          await expect(chips).toHaveText(['Urgent', 'Account access'])
          await tags.fill('')
          await tags.press('Backspace')
          await expect(chips).toHaveText(['Urgent'])
          await expect.poll(() => submittedTags(page)).toEqual(['urgent'])
        })

        await test.step('APP-PAGES-COMBOBOX-012: chips without multiple is refused at boot, naming multiple', async () => {
          await expect(
            startServerWithSchema(comboboxTypeApp({ chips: true }), { freshDatabase: true })
          ).rejects.toThrow(/`chips`[\s\S]*`multiple: true`/)
        })

        await test.step('APP-PAGES-COMBOBOX-014: a defaultValue list opens chosen, drawn as chips, and submits each value', async () => {
          await startServerWithSchema(
            ticketTagsApp({ chips: true, defaultValue: ['billing', 'urgent'] }),
            { freshDatabase: true }
          )
          await page.goto('/form')
          await waitForIslandReady(page)
          await expect(chips).toHaveText(['Billing', 'Urgent'])
          await expect.poll(() => submittedTags(page)).toEqual(['billing', 'urgent'])
          await tags.click()
          await expect(page.getByRole('option', { name: 'Billing', exact: true })).toHaveAttribute(
            'aria-selected',
            'true'
          )
          await expect(page.getByRole('option', { name: 'Bug', exact: true })).not.toHaveAttribute(
            'aria-selected',
            'true'
          )
          await page.keyboard.press('Escape')
          await page.getByRole('button', { name: 'Remove Billing' }).click()
          await expect.poll(() => submittedTags(page)).toEqual(['urgent'])
        })

        await test.step('APP-PAGES-COMBOBOX-015: a defaultValue list without multiple is refused at boot, naming multiple', async () => {
          await expect(
            startServerWithSchema(
              comboboxTypeApp({
                props: { id: 'ticket-priority', label: 'Priority' },
                options: [
                  { label: 'Low', value: 'low' },
                  { label: 'High', value: 'high' },
                ],
                defaultValue: ['low', 'high'],
              }),
              { freshDatabase: true }
            )
          ).rejects.toThrow(/defaultValue[\s\S]*multiple/)
          await expect(
            startServerWithSchema({
              name: 'test-app',
              tables: [
                {
                  id: 1,
                  name: 'clients',
                  fields: [{ id: 1, name: 'name', type: 'single-line-text' }],
                  permissions: { read: 'all' },
                },
              ],
              pages: [
                {
                  id: '1',
                  name: 'deal',
                  path: '/deal',
                  components: [
                    {
                      type: 'record-picker',
                      dataSource: { table: 'clients', displayField: 'name' },
                      defaultValue: ['1', '2'],
                      props: { label: 'Client' },
                    },
                  ],
                },
              ],
            } as unknown as AppEncoded)
          ).rejects.toThrow(/defaultValue[\s\S]*multiple/)
        })
      }

      await test.step('APP-PAGES-COMBOBOX-013: the caption names the text input and focuses it when clicked', async () => {
        await startServerWithSchema(comboboxTypeApp({}), { freshDatabase: true })
        await page.goto('/form')
        await waitForIslandReady(page)
        const input = page.getByPlaceholder('Search frameworks...')
        await expect(input).toHaveAccessibleName('Framework')
        await page.getByText('Framework', { exact: true }).click()
        await expect(input).toBeFocused()
      })
    }
  )
})

// ── The search input is labelled by its caption ──────────────────────
//
// Base UI's `Combobox.Label` is associated with the combobox's TRIGGER. The
// field a reader types into is the input, and a caption that does not label it
// leaves a screen-reader user on an input announced by its placeholder, if at
// all, while a sighted reader who clicks the caption lands nowhere. The input
// must be labelled by the caption the reader sees: named by it, and focused
// when it is clicked (WCAG 1.3.1, 4.1.2).

test.describe('US-PAGES-FORM-CONTROLS-006: Combobox Component — the caption labels the input', () => {
  test(
    'APP-PAGES-COMBOBOX-013: the combobox text input is named by its visible caption and takes focus when the caption is clicked, in single and chips mode',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a framework picker whose caption reads "Framework"
      await startServerWithSchema(comboboxTypeApp({}))
      await page.goto('/form')
      await waitForIslandReady(page)

      // THEN: the field a reader types into is named by the caption — the
      // text input itself, not only the button that opens the list
      const input = page.getByPlaceholder('Search frameworks...')
      await expect(input).toHaveAccessibleName('Framework')

      // WHEN: the reader clicks the caption
      await page.getByText('Framework', { exact: true }).click()

      // THEN: the text input takes focus, as a labelled field's does
      await expect(input).toBeFocused()

      // AND: a tag picker drawing its choices as chips labels its input the same way
      await startServerWithSchema(ticketTagsApp({ chips: true }))
      await page.goto('/form')
      await waitForIslandReady(page)
      const tagsInput = page.getByPlaceholder('Search tags...')
      await expect(tagsInput).toHaveAccessibleName('Tags')
      await page.getByText('Tags', { exact: true }).click()
      await expect(tagsInput).toBeFocused()
    }
  )
})
