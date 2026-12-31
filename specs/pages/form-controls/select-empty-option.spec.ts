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
 * E2E specs for `select.emptyOption` — the UNSET choice, as a config key.
 *
 * Source: src/domain/models/app/pages/components/component-types/form-controls/select.ts — `emptyOption`
 * Source: src/domain/models/app/pages/select-empty-option-validation.ts — the coherence rules
 * Source: src/domain/models/app/pages/select-empty-option.ts — `withEmptyOption`
 * Source: src/presentation/render/registry/island-form-components.tsx — the `select` renderer
 *
 * WHAT THE KEY IS FOR. The choices of a `select` that come from a `dataSource` hold no row of the
 * author's own: the binding REPLACES `options` outright, and `options` XOR `dataSource` is refused
 * at decode — so without the key a filter bar over a system endpoint opens on whichever row happens
 * to sort first, and contradicts the unfiltered count printed beside it. `placeholder` does not
 * fill the hole: it renders only when the list is EMPTY, and it is inert.
 *
 * WHICH ASSERTIONS DISCRIMINATE. `-003` is a POSITIVE CONTROL on the OTHER
 * control: the themed listbox must receive the identical first option, so an
 * implementation cannot green the native case by writing the row into the SSR
 * markup alone and leaving the hydrated island a choice short. `-007` is the
 * second positive control: a select declaring NO `emptyOption` whose source
 * resolves nothing must still show its `placeholder`, so the rule cannot be a blanket "always
 * prepend a blank row".
 */

/** A native filter bound to a system option source, beside the grid it drives. */
const boundFilterApp = {
  name: 'select-empty-option-bound-app',
  // `as const` on the WHOLE object: without it `auth.strategies` widens to
  // `{ type: string }[]` and no longer matches the discriminated tuple.
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  pages: [
    {
      id: 'roles',
      name: 'roles',
      path: '/roles',
      meta: { lang: 'en-US', title: 'Roles', description: 'Roles directory' },
      components: [
        {
          type: 'native-select',
          props: { id: 'tier-filter', label: 'Filter by tier' },
          emptyOption: { label: 'All tiers' },
          dataSource: {
            system: { endpoint: '/api/admin/roles', rowsKey: 'roles', idKey: 'name' },
            valueKey: 'name',
            labelKey: 'name',
          },
          publishes: { bindTo: 'roles-filter', param: 'tier' },
        },
        {
          type: 'table',
          props: { id: 'roles-grid', 'aria-label': 'Roles' },
          dataSource: {
            system: {
              endpoint: '/api/admin/roles',
              rowsKey: 'roles',
              idKey: 'name',
              bindTo: 'roles-filter',
              sharedFilter: {},
            },
          },
          columns: [{ field: 'name', label: 'Name' }],
        },
      ],
    },
  ],
} as const

/**
 * Both controls on one page, each carrying an `emptyOption` — the themed one
 * from a static list, the platform one too. Same page on purpose: a renderer
 * that served only one of them would otherwise need a second app to notice.
 */
const bothControlsApp = {
  name: 'select-empty-option-app',
  pages: [
    {
      id: 'form',
      name: 'form',
      path: '/form',
      meta: { lang: 'en-US', title: 'Filters', description: 'Two controls' },
      components: [
        {
          type: 'native-select',
          props: { id: 'status-filter', label: 'Filter by status' },
          emptyOption: { label: 'Any status' },
          options: [
            { label: 'Failed', value: 'failed' },
            { label: 'Succeeded', value: 'succeeded' },
          ],
        },
        {
          type: 'select',
          props: { id: 'country-select', label: 'Country' },
          emptyOption: { label: 'Any country' },
          options: [
            { label: 'France', value: 'fr' },
            { label: 'Germany', value: 'de' },
          ],
        },
      ],
    },
  ],
} as const

/** A bound native select with NO `emptyOption`, over an endpoint with no rows. */
const noRowsApp = {
  name: 'select-empty-option-placeholder-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  pages: [
    {
      id: 'agents',
      name: 'agents',
      path: '/agents',
      meta: { lang: 'en-US', title: 'Agents', description: 'Agents directory' },
      components: [
        {
          type: 'native-select',
          props: { id: 'agent-filter', label: 'Filter by agent', placeholder: 'No agents yet' },
          dataSource: {
            system: { endpoint: '/api/admin/agents', rowsKey: 'agents', idKey: 'name' },
            valueKey: 'name',
            labelKey: 'name',
          },
        },
      ],
    },
  ],
} as const

/**
 * Themed filters at rest (APP-PAGES-SELECT-EMPTY-OPTION-008, and -009 for the two comboboxes): one declares
 * an `emptyOption` and no `defaultValue`, the other the same row beside a
 * `defaultValue`. The second is the positive control — a declared value still
 * beats the row, so the rule cannot be "always select the first option".
 */
const restingFiltersApp = {
  name: 'select-empty-option-resting-app',
  pages: [
    {
      id: 'journal',
      name: 'journal',
      path: '/journal',
      meta: { lang: 'en-US', title: 'Journal', description: 'Ledger entries' },
      components: [
        {
          type: 'select',
          props: { 'aria-label': 'Entry kind' },
          emptyOption: { label: 'Income and expenses' },
          options: [
            { label: 'Income', value: 'income' },
            { label: 'Expenses', value: 'expense' },
          ],
        },
        {
          type: 'select',
          props: { 'aria-label': 'Currency' },
          emptyOption: { label: 'Any currency' },
          defaultValue: 'gbp',
          options: [
            { label: 'Euro', value: 'eur' },
            { label: 'Pound sterling', value: 'gbp' },
          ],
        },
        // The type-ahead control (`combobox`) rests by the same rule
        // (APP-PAGES-SELECT-EMPTY-OPTION-009).
        {
          type: 'combobox',
          props: { 'aria-label': 'Counterparty' },
          emptyOption: { label: 'Any counterparty' },
          options: [
            { label: 'Atelier Morin', value: 'morin' },
            { label: 'Brasserie Exemple', value: 'exemple' },
          ],
        },
        {
          type: 'combobox',
          props: { 'aria-label': 'Account' },
          emptyOption: { label: 'Any account' },
          defaultValue: 'bank',
          options: [
            { label: 'Bank', value: 'bank' },
            { label: 'Cash', value: 'cash' },
          ],
        },
      ],
    },
  ],
} as const

/** One page holding whatever incoherent control a refusal case is about. */
const withSelect = (select: unknown) =>
  ({
    name: 'select-empty-option-refusal-app',
    pages: [
      {
        id: 'form',
        name: 'form',
        path: '/form',
        meta: { lang: 'en-US', title: 'Filters', description: 'One control' },
        components: [select],
      },
    ],
  }) as const

const ADMIN = { email: 'admin@example.com', password: 'AdminPass123!', name: 'Console Admin' }

/**
 * Captured `/api/admin/roles` request URLs, newest last.
 *
 * The subscriber's OWN request is the oracle for `-002`, not the grid's row
 * count: whether the endpoint honours an unknown `tier` param is its business,
 * while what the unset choice publishes is this key's. Reading the URL asserts
 * exactly the property under test and nothing the endpoint happens to do.
 */
const captureRoleReads = (page: Page): string[] => {
  const seen: string[] = []
  page.on('request', (request) => {
    if (request.url().includes('/api/admin/roles')) seen.push(request.url())
  })
  return seen
}

/**
 * Makes the roles read honour the `tier` it is sent. The endpoint itself does
 * not filter on it, so without this a filtered grid and a cleared one draw the
 * same rows and the clear cannot be seen. A read naming a tier is answered with
 * the roles of that name only; a read naming none is passed through.
 */
const narrowRolesByTier = (page: Page) =>
  page.route('**/api/admin/roles**', async (route) => {
    const tier = new URL(route.request().url()).searchParams.get('tier')
    if (tier === null) return route.continue()
    const response = await route.fetch()
    const body = (await response.json()) as { roles?: readonly { name?: string }[] }
    await route.fulfill({
      response,
      json: { ...body, roles: (body.roles ?? []).filter((role) => role.name === tier) },
    })
  })

/** The roles grid's rows, header included: a count to compare with itself. */
const gridRows = (page: Page) => page.locator('#roles-grid').getByRole('row')

/** A role's name as the grid draws it. */
const roleCell = (page: Page, name: string) =>
  page.locator('#roles-grid').getByRole('cell', { name, exact: true })

/** A bounded `toPass` window — the default is the whole test timeout. */
const MERGE_WINDOW = { timeout: 8000 }

test.describe('US-PAGES-FORM-CONTROLS-SELECT-EMPTY-OPTION: select empty option', () => {
  test(
    'APP-PAGES-SELECT-EMPTY-OPTION-001: a system-sourced filter opens on the unset choice',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: a native filter whose choices come from a read endpoint, with an
      // "All tiers" row declared beside the binding
      await startServerWithSchema(boundFilterApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the page is served
      await page.goto('/roles')
      const control = page.getByLabel('Filter by tier')
      await expect(control).toBeVisible()

      // THEN: the FIRST option is the unset one, it submits the empty string,
      // and — having no `defaultValue` to beat it — document order leaves it
      // selected. Without the row the control opens pre-filtered on whichever role sorts first.
      await expect(control.locator('option').first()).toHaveText('All tiers')
      await expect(control.locator('option').first()).toHaveAttribute('value', '')
      await expect(control).toHaveValue('')

      // ...and the endpoint's own rows are still there behind it, so the row is
      // an ADDITION rather than a replacement of the resolved list.
      await expect(control.locator('option', { hasText: 'member' })).toHaveCount(1)
      await expect(control.locator('option')).not.toHaveCount(1)
    }
  )

  test(
    'APP-PAGES-SELECT-EMPTY-OPTION-002: choosing it clears the shared filter it publishes',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: the filter bar and the grid it drives
      await startServerWithSchema(boundFilterApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const reads = captureRoleReads(page)
      await narrowRolesByTier(page)
      await page.goto('/roles')
      await expect(roleCell(page, 'admin')).toBeVisible()
      const fullCount = await gridRows(page).count()

      // WHEN: a real tier is chosen, and then the unset choice
      const control = page.getByLabel('Filter by tier')
      await control.selectOption('member')
      await expect(async () => {
        expect(reads.some((url) => url.includes('tier=member'))).toBe(true)
      }).toPass(MERGE_WINDOW)
      await expect(roleCell(page, 'admin')).toHaveCount(0)
      const beforeClear = reads.length
      await control.selectOption('')

      // THEN: the grid is back to every role, and no read after the clear names
      // the parameter. The unset row publishes the empty string on the same
      // channel, which the fetch layer drops — so "All" needs no special case
      // downstream. The unfiltered read may be answered from the page's query
      // cache (the grid made it on load) and then sends nothing, so the proof is
      // the restored grid, never "a new read went out". A clear that changed
      // nothing leaves the grid narrowed; one that published the literal label
      // reads `tier=All tiers`, which narrows it to nothing.
      await expect(roleCell(page, 'admin')).toBeVisible()
      await expect(gridRows(page)).toHaveCount(fullCount)
      expect(reads.slice(beforeClear).filter((url) => url.includes('tier='))).toEqual([])
    }
  )

  test(
    'APP-PAGES-SELECT-EMPTY-OPTION-003: the themed control receives the identical first option',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: one page carrying both controls, each declaring an `emptyOption`
      await startServerWithSchema(bothControlsApp)

      // WHEN: the themed control hydrates
      await page.goto('/form')
      const island = page.locator('[data-island="select"]')
      await expect(island).toHaveCount(1)

      // THEN: the row is in the island's OWN props, not only in the SSR markup.
      // This is the positive control: writing the option into the server HTML
      // alone would green the native case and leave the hydrated listbox a
      // choice short — a control that silently loses "Any country" the instant
      // its bundle lands.
      const props = JSON.parse((await island.getAttribute('data-island-props')) ?? '{}') as {
        options?: readonly { label: string; value: string }[]
      }
      expect(props.options?.[0]).toEqual({ label: 'Any country', value: '' })
      expect(props.options?.map((o) => o.value)).toEqual(['', 'fr', 'de'])
    }
  )

  test(
    'APP-PAGES-SELECT-EMPTY-OPTION-004: a statically-authored list gets the same row',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a native control whose choices are written in the config
      await startServerWithSchema(bothControlsApp)

      // WHEN: the operator picks a real status and then the unset one
      await page.goto('/form')
      const control = page.getByLabel('Filter by status')
      await control.selectOption('failed')
      await expect(control).toHaveValue('failed')
      await control.selectOption('')

      // THEN: the unset choice is selectable, is first, and reads back as the
      // empty string — the key means the same thing whether the choices were
      // authored or resolved, which is why it lives on the control rather than
      // on the binding.
      await expect(control).toHaveValue('')
      await expect(control.locator('option').first()).toHaveText('Any status')
    }
  )

  test(
    'APP-PAGES-SELECT-EMPTY-OPTION-005: an emptyOption on a multiple select is refused at boot',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN/WHEN: a multi-select asking for a row that would JOIN the
      // selection rather than clear it
      // THEN: the config does not decode, and the message names both keys
      await expect(
        startServerWithSchema(
          withSelect({
            type: 'select',
            multiple: true,
            emptyOption: { label: 'All' },
            props: { id: 'status-filter' },
            options: [{ label: 'Failed', value: 'failed' }],
          })
        )
      ).rejects.toThrow(/emptyOption.*multiple|multiple.*emptyOption/s)
    }
  )

  test(
    'APP-PAGES-SELECT-EMPTY-OPTION-006: an emptyOption beside an already-empty option is refused at boot',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN/WHEN: a static list that already submits the empty string
      // THEN: refused — two choices with one value cannot be told apart when
      // the selection is read back
      await expect(
        startServerWithSchema(
          withSelect({
            type: 'select',
            emptyOption: { label: 'All' },
            props: { id: 'status-filter' },
            options: [
              { label: 'Everything', value: '' },
              { label: 'Failed', value: 'failed' },
            ],
          })
        )
      ).rejects.toThrow(/Everything/)

      // ...while the same list WITHOUT the declaration still decodes AND still
      // renders its empty-valued row, so the rule refuses the COLLISION rather
      // than the empty value itself. Without this half, a blanket ban on
      // `value: ''` would satisfy the assertion above.
      await startServerWithSchema(
        withSelect({
          type: 'native-select',
          props: { id: 'status-filter', label: 'Filter by status' },
          options: [
            { label: 'Everything', value: '' },
            { label: 'Failed', value: 'failed' },
          ],
        })
      )
      await page.goto('/form')
      await expect(page.getByLabel('Filter by status').locator('option').first()).toHaveText(
        'Everything'
      )
    }
  )

  test(
    'APP-PAGES-SELECT-EMPTY-OPTION-007: a control without one still shows its placeholder',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: a bound native select declaring NO `emptyOption`, over an
      // endpoint that resolves no rows
      await startServerWithSchema(noRowsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the page is served
      await page.goto('/agents')
      const control = page.getByLabel('Filter by agent')
      await expect(control).toBeVisible()

      // THEN: the placeholder is what shows — unchanged. The positive control:
      // an implementation that always prepends a blank row would replace this
      // line and lose the one message an empty control has to give.
      await expect(control.locator('option')).toHaveCount(1)
      await expect(control.locator('option').first()).toHaveText('No agents yet')
    }
  )

  test(
    'APP-PAGES-SELECT-EMPTY-OPTION-008: a themed select with an emptyOption and no defaultValue opens on that row, and a declared defaultValue still wins',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an "Entry kind" filter declaring an "Income and expenses" row and
      // no defaultValue, beside a "Currency" filter whose defaultValue is gbp
      await startServerWithSchema(restingFiltersApp)

      // WHEN: the page opens
      await page.goto('/journal')
      const kind = page.getByRole('combobox', { name: 'Entry kind' })
      await expect(kind).toBeVisible()

      // THEN: the trigger reads the row's label, not a placeholder
      await expect(kind).toHaveText('Income and expenses')
      await expect(kind).not.toHaveAttribute('data-placeholder')

      // AND: once the list is open, that row is the selected option
      await kind.click()
      await expect(page.getByRole('option', { name: 'Income and expenses' })).toHaveAttribute(
        'aria-selected',
        'true'
      )
      await expect(page.getByRole('option', { name: 'Income', exact: true })).toHaveAttribute(
        'aria-selected',
        'false'
      )
      await page.keyboard.press('Escape')

      // AND: the filter declaring a defaultValue opens on that value instead
      const currency = page.getByRole('combobox', { name: 'Currency' })
      await expect(currency).toHaveText('Pound sterling')
    }
  )

  // The server resolves an absent defaultValue to the empty row's '' for the combobox as for the
  // themed select: this pins the type-ahead half so the two cannot drift apart.
  test(
    'APP-PAGES-SELECT-EMPTY-OPTION-009: a combobox with an emptyOption and no defaultValue rests on that row, a declared defaultValue still wins, and a search matching nothing lists no row',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a "Counterparty" combobox declaring an "Any counterparty" row and
      // no defaultValue, beside an "Account" combobox whose defaultValue is bank
      await startServerWithSchema(restingFiltersApp)

      // WHEN: the page opens
      await page.goto('/journal')
      const counterparty = page.getByRole('combobox', { name: 'Counterparty' })
      await expect(counterparty).toBeVisible()

      // THEN: the search field reads the row's label, not the placeholder
      await expect(counterparty).toHaveValue('Any counterparty')

      // AND: once the list is open, that row is the selected option and no other
      await counterparty.click()
      await expect(page.getByRole('option', { name: 'Any counterparty' })).toHaveAttribute(
        'aria-selected',
        'true'
      )
      await expect(page.getByRole('option', { name: 'Atelier Morin' })).toHaveAttribute(
        'aria-selected',
        'false'
      )

      // AND: a search matching no option lists no row — the empty row is not a match for everything
      await counterparty.fill('zzz')
      await expect(page.getByRole('option')).toHaveCount(0)
      await page.keyboard.press('Escape')

      // AND: the combobox declaring a defaultValue opens on that value
      await expect(page.getByRole('combobox', { name: 'Account' })).toHaveValue('Bank')
    }
  )

  test(
    'APP-PAGES-SELECT-EMPTY-OPTION-REGRESSION: a sourced filter bar opens unfiltered and returns to it',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      await test.step('APP-PAGES-SELECT-EMPTY-OPTION-005 + APP-PAGES-SELECT-EMPTY-OPTION-006: incoherent declarations are refused at boot', async () => {
        await expect(
          startServerWithSchema(
            withSelect({
              type: 'select',
              multiple: true,
              emptyOption: { label: 'All' },
              options: [{ label: 'Failed', value: 'failed' }],
            })
          )
        ).rejects.toThrow(/multiple/)
        await expect(
          startServerWithSchema(
            withSelect({
              type: 'select',
              emptyOption: { label: 'All' },
              options: [{ label: 'Everything', value: '' }],
            })
          )
        ).rejects.toThrow(/Everything/)
      })

      await test.step('APP-PAGES-SELECT-EMPTY-OPTION-003 + APP-PAGES-SELECT-EMPTY-OPTION-004: both controls carry the row', async () => {
        await startServerWithSchema(bothControlsApp)
        await page.goto('/form')
        const control = page.getByLabel('Filter by status')
        await expect(control.locator('option').first()).toHaveText('Any status')
        await control.selectOption('failed')
        await expect(control).toHaveValue('failed')
        await control.selectOption('')
        await expect(control).toHaveValue('')

        const island = page.locator('[data-island="select"]')
        const props = JSON.parse((await island.getAttribute('data-island-props')) ?? '{}') as {
          options?: readonly { label: string; value: string }[]
        }
        expect(props.options?.[0]).toEqual({ label: 'Any country', value: '' })
      })

      await test.step('APP-PAGES-SELECT-EMPTY-OPTION-001 + APP-PAGES-SELECT-EMPTY-OPTION-002: a sourced filter opens unfiltered and returns to it', async () => {
        await startServerWithSchema(boundFilterApp, { adminBootstrap: ADMIN })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        const reads = captureRoleReads(page)
        await narrowRolesByTier(page)
        await page.goto('/roles')
        const control = page.getByLabel('Filter by tier')
        await expect(control.locator('option').first()).toHaveText('All tiers')
        await expect(control).toHaveValue('')
        await expect(roleCell(page, 'admin')).toBeVisible()
        const fullCount = await gridRows(page).count()

        await control.selectOption('member')
        await expect(async () => {
          expect(reads.some((url) => url.includes('tier=member'))).toBe(true)
        }).toPass(MERGE_WINDOW)
        await expect(roleCell(page, 'admin')).toHaveCount(0)
        const beforeClear = reads.length
        await control.selectOption('')
        await expect(roleCell(page, 'admin')).toBeVisible()
        await expect(gridRows(page)).toHaveCount(fullCount)
        expect(reads.slice(beforeClear).filter((url) => url.includes('tier='))).toEqual([])
        await page.unroute('**/api/admin/roles**')
      })

      await test.step('APP-PAGES-SELECT-EMPTY-OPTION-007: a control without one still shows its placeholder', async () => {
        await startServerWithSchema(noRowsApp, { adminBootstrap: ADMIN })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await page.goto('/agents')
        await expect(page.getByLabel('Filter by agent').locator('option')).toHaveCount(1)
        await expect(page.getByLabel('Filter by agent').locator('option').first()).toHaveText(
          'No agents yet'
        )
      })

      await test.step('APP-PAGES-SELECT-EMPTY-OPTION-008: a themed select with an emptyOption and no defaultValue opens on that row', async () => {
        await startServerWithSchema(restingFiltersApp)
        await page.goto('/journal')
        const kind = page.getByRole('combobox', { name: 'Entry kind' })
        await expect(kind).toHaveText('Income and expenses')
        await expect(kind).not.toHaveAttribute('data-placeholder')
        await kind.click()
        await expect(page.getByRole('option', { name: 'Income and expenses' })).toHaveAttribute(
          'aria-selected',
          'true'
        )
        await page.keyboard.press('Escape')
        await expect(page.getByRole('combobox', { name: 'Currency' })).toHaveText('Pound sterling')
      })

      // Same page as the step above: the comboboxes sit beside the themed filters.
      await test.step('APP-PAGES-SELECT-EMPTY-OPTION-009: a combobox with an emptyOption and no defaultValue rests on that row', async () => {
        // WHEN: the page opens
        await page.goto('/journal')
        const counterparty = page.getByRole('combobox', { name: 'Counterparty' })
        await expect(counterparty).toBeVisible()

        // THEN: the search field reads the row's label, not the placeholder
        await expect(counterparty).toHaveValue('Any counterparty')

        // AND: once the list is open, that row is the selected option and no other
        await counterparty.click()
        await expect(page.getByRole('option', { name: 'Any counterparty' })).toHaveAttribute(
          'aria-selected',
          'true'
        )
        await expect(page.getByRole('option', { name: 'Atelier Morin' })).toHaveAttribute(
          'aria-selected',
          'false'
        )

        // AND: a search matching no option lists no row — the empty row is not a match for everything
        await counterparty.fill('zzz')
        await expect(page.getByRole('option')).toHaveCount(0)
        await page.keyboard.press('Escape')

        // AND: the combobox declaring a defaultValue opens on that value
        await expect(page.getByRole('combobox', { name: 'Account' })).toHaveValue('Bank')
      })
    }
  )
})
