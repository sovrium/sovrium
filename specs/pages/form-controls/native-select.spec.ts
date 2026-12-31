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
 * E2E specs for `type: native-select` — the browser's own control as a config
 * choice. Spelling it `select` with `native: true` is refused, naming the type (`-006`).
 *
 * Source: src/domain/models/app/pages/components/component-types/form-controls/native-select.ts
 * Source: src/domain/models/app/pages/select-native-validation.ts — the coherence rules
 * Source: src/presentation/render/registry/island-form-components.tsx — the `select` renderer
 * Source: src/presentation/render/elements/select-ssr-options.tsx — `renderSsrSelectOptions`
 *
 * WHAT IT IS. For a `select`, the server renders a real element with real choices inside it and
 * disables it only because an island is about to replace it. `type: native-select` is that element
 * left enabled and never replaced.
 *
 * WHY IT IS A PLATFORM KEY AND NOT AN ADMIN ESCAPE HATCH. Sovrium's own
 * operator console drives two filter dropdowns through a test driver's
 * "choose this option" verb and reads their value back — roughly twenty
 * assertions in `specs/admin/console/dashboard/automations-runs.spec.ts`. Neither verb
 * works against a trigger-plus-listbox, because both address the ELEMENT rather
 * than the role. That is a property of every dense operator surface, not of
 * this console, and the same is true of the three other reasons the schema's
 * own doc comment records (no hydration, the platform's accessible control, the
 * ecosystem's addressable element).
 *
 * WHICH ASSERTIONS DISCRIMINATE. `-005` is a POSITIVE CONTROL: the default
 * `select` on the same page must keep hydrating into the themed listbox. Without
 * it, an implementation could green `-001` and `-002` by deleting the island
 * entirely, and every marketing surface would silently lose its themed control.
 * `-006` and `-007` are decode-time guarantees.
 */

/**
 * A `<select>` carrying the `disabled` ATTRIBUTE, followed by the choices.
 *
 * Matches the attribute name only — ` disabled` followed by `=`, whitespace,
 * `/` or `>` — never the `disabled:` variant prefix that shadcn/ui's
 * NativeSelect recipe writes inside its `class` attribute
 * (`disabled:pointer-events-none`), which says how a disabled control WOULD
 * look and does not disable anything.
 */
const DISABLED_SELECT_BEFORE_CHOICES = /<select\b[^>]*\sdisabled(?=[\s=/>])[^>]*>[\s\S]*?Succeeded/

const ADMIN = { email: 'admin@example.com', password: 'AdminPass123!', name: 'Console Admin' }

/**
 * A bounded `toPass` window. The default is the whole test timeout, so an unbounded window would
 * make a failure take minutes to show.
 */
const MERGE_WINDOW = { timeout: 8000 }

/**
 * The bound control's OWN delivered markup — its wrapping label and everything
 * inside it.
 *
 * ─── WHY NOT `page.content()` ───────────────────────────────────────────────
 *
 * `APP-PAGES-SELECT-OPTION-SOURCE-003` asserts this property page-wide, and can:
 * its app holds a select and nothing else bound to that endpoint. `boundApp`
 * here deliberately puts a SUBSCRIBER grid beside the filter, and a subscriber
 * re-reads from the browser — so its `dataSource.system.endpoint` is in the
 * island props by design, and `-008` in this very file requires that read to
 * happen. A page-wide assertion would therefore contradict its own sibling
 * criterion, and no implementation could satisfy both.
 *
 * The property a `native-select` actually owes is that the CONTROL does not ship
 * its binding: the resolved `<option>` values travel, `endpoint` / `labelKey` /
 * `rowsKey` do not. That is what this reads, and it still fails if the option
 * source ever regresses into client-side resolution.
 */
const readControlMarkup = (page: Page): Promise<string> =>
  page.locator('#tier-filter').evaluate((el) => (el.closest('label') ?? el).outerHTML)

/** Captured `/api/admin/roles` request URLs, newest last. */
const captureRoleReads = (page: Page): string[] => {
  const seen: string[] = []
  page.on('request', (request) => {
    if (request.url().includes('/api/admin/roles')) seen.push(request.url())
  })
  return seen
}

/**
 * One page carrying BOTH controls: the platform one under test, and the themed
 * one that must not change. Same page on purpose — a control that regressed
 * would otherwise need a second app to notice.
 */
const bothControlsApp = {
  name: 'select-native-app',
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
          options: [
            { label: 'All', value: '' },
            { label: 'Failed', value: 'failed' },
            { label: 'Succeeded', value: 'succeeded' },
          ],
        },
        {
          type: 'select',
          props: { id: 'country-select', label: 'Country' },
          options: [
            { label: 'France', value: 'fr' },
            { label: 'Germany', value: 'de' },
          ],
          defaultValue: 'de',
        },
      ],
    },
  ],
} as const

/** A native filter bound to a system option source, beside the grid it drives. */
const boundApp = {
  name: 'select-native-bound-app',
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

/** One page holding whatever incoherent control a refusal case is about. */
const withSelect = (select: unknown) =>
  ({
    name: 'select-native-refusal-app',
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

/**
 * The filter bar declared by its shadcn name, beside a themed `select` that
 * must keep hydrating. `type: native-select` carries the same choices as
 * `bothControlsApp`, with its unset choice declared through `emptyOption`.
 */
const nativeSelectTypeApp = withSelect({
  type: 'native-select',
  props: { id: 'status-filter', label: 'Filter by status' },
  emptyOption: { label: 'All' },
  options: [
    { label: 'Failed', value: 'failed' },
    { label: 'Succeeded', value: 'succeeded' },
  ],
})

/** The same page with the themed control beside it, as the positive control. */
const nativeSelectBesideThemedApp = {
  ...nativeSelectTypeApp,
  pages: [
    {
      ...nativeSelectTypeApp.pages[0],
      components: [
        nativeSelectTypeApp.pages[0].components[0],
        {
          type: 'select',
          props: { id: 'country-select', label: 'Country' },
          options: [
            { label: 'France', value: 'fr' },
            { label: 'Germany', value: 'de' },
          ],
          defaultValue: 'de',
        },
      ],
    },
  ],
} as const

test.describe('US-PAGES-FORM-CONTROLS-SELECT-NATIVE: native select', () => {
  test(
    "APP-PAGES-SELECT-NATIVE-001: a native select answers the driver's choose-an-option verb",
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a page declaring a labelled `native-select` filter
      await startServerWithSchema(bothControlsApp)

      // WHEN: the operator chooses an option by its value
      await page.goto('/form')
      await page.getByLabel('Filter by status').selectOption('failed')

      // THEN: the choice is readable back off the control. Both halves address
      // the ELEMENT, not the role: against a trigger plus a portalled listbox, `selectOption` fails
      // with "Element is not a <select> element" before any assertion runs.
      await expect(page.getByLabel('Filter by status')).toHaveValue('failed')

      // ...and the empty value is a real, selectable choice rather than a
      // placeholder, because "All" is how a filter bar says "do not filter".
      await page.getByLabel('Filter by status').selectOption('')
      await expect(page.getByLabel('Filter by status')).toHaveValue('')
    }
  )

  test(
    'APP-PAGES-SELECT-NATIVE-002: it mounts no island — only the themed sibling on the same page does',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the two-control page
      await startServerWithSchema(bothControlsApp)

      // WHEN: the page is served
      await page.goto('/form')
      await expect(page.getByLabel('Filter by status')).toBeVisible()

      // THEN: exactly ONE select island is mounted — the themed control's. The count is what makes
      // this discriminating: an island replacing the native control would make it two, and "not
      // zero" would pass either way.
      await expect(page.locator('[data-island="select"]')).toHaveCount(1)
      await expect(page.locator('[data-island="select"]')).toHaveAttribute('id', 'country-select')
    }
  )

  test(
    'APP-PAGES-SELECT-NATIVE-003: the first response carries an ENABLED control with its choices',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the two-control page
      await startServerWithSchema(bothControlsApp)

      // WHEN: the document is read as the server sent it, with no scripting in
      // the path at all
      await page.goto('/form')
      const html = await (await page.request.get('/form')).text()

      // THEN: the choices are in that first response — AND the control is not the inert
      // placeholder. A server-rendered `select` carries `disabled` because an island is about to
      // take over, so a visitor with no JavaScript can read the options and pick none of them.
      expect(html).toContain('Succeeded')
      expect(html).not.toMatch(DISABLED_SELECT_BEFORE_CHOICES)
    }
  )

  test(
    'APP-PAGES-SELECT-NATIVE-004: a native select resolves a system option source',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: a native filter whose options come from a read endpoint
      await startServerWithSchema(boundApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the directory is opened
      await page.goto('/roles')

      // THEN: the operator's live values are the control's real options, and
      // the CONTROL's own markup carries the resolved choices rather than the
      // binding that produced them (S4) — the two properties the option source
      // already guarantees for the themed control, kept when the control
      // changes.
      await page.getByLabel('Filter by tier').selectOption('member')
      await expect(page.getByLabel('Filter by tier')).toHaveValue('member')
      expect(await readControlMarkup(page)).not.toContain('/api/admin/roles')
      expect(await readControlMarkup(page)).not.toContain('labelKey')
    }
  )

  test(
    'APP-PAGES-SELECT-NATIVE-005: the default select is UNCHANGED — it still hydrates the themed listbox',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the same page, looked at from the other control's side
      await startServerWithSchema(bothControlsApp)

      // WHEN: the page is served
      await page.goto('/form')

      // THEN: a select that did NOT ask for the platform control still gets the
      // themed one — a trigger showing the selected option's label, whose list
      // opens on click. This is the control every marketing surface ships, and
      // it is why `native` is opt-in rather than a change of default.
      const trigger = page.getByRole('combobox', { name: 'Country' })
      await expect(trigger).toHaveText(/Germany/)
      await trigger.click()
      await expect(page.getByRole('option', { name: 'France', exact: true })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-SELECT-NATIVE-006: native: true on a select is refused at boot, naming type: native-select',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: the status filter written as a `select` with a native flag. The key is assembled
      // from pieces so no migration sweep rewrites the input under test.
      const retiredKey = ['nat', 'ive'].join('')

      // WHEN: the app boots
      // THEN: the boot fails, and the message names the type that IS the
      // browser's own control — renaming `type` is the whole migration
      await expect(
        startServerWithSchema(
          withSelect({
            type: 'select',
            [retiredKey]: true,
            props: { id: 'status-filter', label: 'Filter by status' },
            options: [{ label: 'All', value: '' }],
          })
        )
      ).rejects.toThrow(
        /`native` does not apply to a `select`: the browser's own control is now `type: native-select`\./
      )

      // AND: a custom value the platform control can never accept is refused
      // on the type too, since it offers only its declared options
      await expect(
        startServerWithSchema(
          withSelect({
            type: 'native-select',
            allowCustomValue: true,
            options: [{ label: 'All', value: '' }],
          })
        )
      ).rejects.toThrow(/allowCustomValue/)
    }
  )

  test(
    'APP-PAGES-SELECT-NATIVE-007: an option icon the platform control cannot paint is refused at boot',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN/WHEN: an option carrying a glyph an `option` element cannot render
      await expect(
        startServerWithSchema(
          withSelect({
            type: 'native-select',
            options: [
              { label: 'All', value: '' },
              { label: 'France', value: 'fr', icon: 'flag' },
            ],
          })
        )
      ).rejects.toThrow(/'France'/)

      // THEN: the refusal is about the COMBINATION, not the icon. The same
      // option on the themed control is the shipped behaviour and still boots —
      // without this half the rule could be satisfied by banning icons outright.
      await startServerWithSchema(
        withSelect({
          type: 'select',
          options: [
            { label: 'All', value: '' },
            { label: 'France', value: 'fr', icon: 'flag' },
          ],
        })
      )
    }
  )

  test(
    "APP-PAGES-SELECT-NATIVE-008: a native select's selection reaches the grid subscribed to its channel",
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: the bound directory, with its reads under observation
      await startServerWithSchema(boundApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const reads = captureRoleReads(page)
      await page.goto('/roles')
      await expect(page.locator('#roles-grid')).toBeVisible()

      // WHEN: the operator narrows the directory
      await page.getByLabel('Filter by tier').selectOption('member')

      // THEN: the grid re-reads with the declared param merged in. `publishes` works from the
      // themed control; this pins that the platform control's own change event is wired to the same
      // channel, which is what a filter bar over an admin endpoint is FOR.
      await expect(async () => {
        expect(reads.some((url) => url.includes('tier=member'))).toBe(true)
      }).toPass(MERGE_WINDOW)
    }
  )

  // ── `type: native-select` — the shadcn name for the same control ─────────
  //
  // The shadcn names are the only spelling, so `-001`..`-008` run on `type: native-select` too, and
  // `-006` pins the refusal of `select` with `native`. `-009`..`-013` pin the type.

  test(
    'APP-PAGES-SELECT-NATIVE-009: type: native-select answers the choose-an-option verb of a test driver, its empty option first',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a filter declared as `type: native-select`, its "All" row
      // declared through `emptyOption` rather than written as an option
      await startServerWithSchema(nativeSelectTypeApp)

      // WHEN: the operator chooses a status by its value
      await page.goto('/form')
      const filter = page.getByLabel('Filter by status')
      await filter.selectOption('failed')

      // THEN: the choice reads back off the ELEMENT — the verb fails with
      // "Element is not a <select> element" against any other control
      await expect(filter).toHaveValue('failed')

      // AND: the unset choice is the first option and submits the empty string,
      // so choosing it is how the filter says "do not filter"
      await expect(filter.locator('option').first()).toHaveText('All')
      await filter.selectOption('')
      await expect(filter).toHaveValue('')
    }
  )

  test(
    'APP-PAGES-SELECT-NATIVE-010: type: native-select arrives enabled in the first response and mounts no island',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the native filter beside a themed `select`
      await startServerWithSchema(nativeSelectBesideThemedApp)

      // WHEN: the document is read as the server sent it
      const html = await (await page.request.get('/form')).text()

      // THEN: the choices are there, and the control holding them is not the
      // disabled placeholder an island would later replace
      expect(html).toContain('Succeeded')
      expect(html).not.toMatch(DISABLED_SELECT_BEFORE_CHOICES)

      // AND: once loaded, the only select island on the page is the themed
      // control's. Counting exactly one is what makes this discriminating — an
      // implementation that dropped every select island would count zero.
      await page.goto('/form')
      await expect(page.getByLabel('Filter by status')).toBeVisible()
      await expect(page.locator('[data-island="select"]')).toHaveCount(1)
      await expect(page.locator('[data-island="select"]')).toHaveAttribute('id', 'country-select')
      await expect(
        page.locator('[data-island]#status-filter, [data-island]:has(#status-filter)')
      ).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-SELECT-NATIVE-011: native on a native-select is refused at boot, saying to drop the key',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN/WHEN: a native-select that still carries the flag the old
      // spelling needed
      // THEN: the boot fails, and the message says the key has nothing to do
      await expect(
        startServerWithSchema(
          withSelect({
            type: 'native-select',
            native: true,
            props: { id: 'status-filter', label: 'Filter by status' },
            options: [{ label: 'Failed', value: 'failed' }],
          })
        )
      ).rejects.toThrow(/`native`[\s\S]*always the browser's own control; drop the key/)
    }
  )

  test(
    'APP-PAGES-SELECT-NATIVE-012: searchable, searchPlaceholder and allowCustomValue on a native-select are refused at boot, naming type: combobox',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: the three keys that describe a list you type into
      const typeAhead = [
        ['searchable', true],
        ['searchPlaceholder', 'Search statuses...'],
        ['allowCustomValue', true],
      ] as const

      for (const [key, value] of typeAhead) {
        // WHEN: one of them is declared on the browser's own control
        // THEN: the boot fails, naming the type that offers type-ahead
        await expect(
          startServerWithSchema(
            withSelect({
              type: 'native-select',
              [key]: value,
              props: { id: 'status-filter', label: 'Filter by status' },
              options: [{ label: 'Failed', value: 'failed' }],
            })
          ),
          key
        ).rejects.toThrow(new RegExp(`\`${key}\`[\\s\\S]*\`type: combobox\``))
      }
    }
  )

  test(
    'APP-PAGES-SELECT-NATIVE-013: a per-option icon on a native-select is refused at boot, naming the option',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN/WHEN: an option carrying a glyph an `option` element cannot paint
      // THEN: the boot fails and names the option, exactly as `-007` refuses
      // the same option
      await expect(
        startServerWithSchema(
          withSelect({
            type: 'native-select',
            props: { id: 'country-filter', label: 'Country' },
            options: [
              { label: 'Germany', value: 'de' },
              { label: 'France', value: 'fr', icon: 'flag' },
            ],
          })
        )
      ).rejects.toThrow(/'France'/)
    }
  )

  test(
    'APP-PAGES-SELECT-NATIVE-REGRESSION: an operator filter bar is driveable, code-free, and does not disturb the themed control',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: one page carrying both controls
      await startServerWithSchema(bothControlsApp)
      await page.goto('/form')

      await test.step('APP-PAGES-SELECT-NATIVE-001: the choose-an-option verb works', async () => {
        await page.getByLabel('Filter by status').selectOption('failed')
        await expect(page.getByLabel('Filter by status')).toHaveValue('failed')
      })

      await test.step('APP-PAGES-SELECT-NATIVE-002: only the themed control mounts an island', async () => {
        await expect(page.locator('[data-island="select"]')).toHaveCount(1)
      })

      await test.step('APP-PAGES-SELECT-NATIVE-003: the first response is already usable', async () => {
        const html = await (await page.request.get('/form')).text()
        expect(html).toContain('Succeeded')
        expect(html).not.toMatch(DISABLED_SELECT_BEFORE_CHOICES)
      })

      await test.step('APP-PAGES-SELECT-NATIVE-005: the themed control is untouched', async () => {
        const trigger = page.getByRole('combobox', { name: 'Country' })
        await expect(trigger).toHaveText(/Germany/)
      })

      await test.step('APP-PAGES-SELECT-NATIVE-006 + APP-PAGES-SELECT-NATIVE-007: incoherent controls are refused at boot', async () => {
        const retiredKey = ['nat', 'ive'].join('')
        await expect(
          startServerWithSchema(
            withSelect({
              type: 'select',
              [retiredKey]: true,
              options: [{ label: 'All', value: '' }],
            })
          )
        ).rejects.toThrow(/`type: native-select`/)
        await expect(
          startServerWithSchema(
            withSelect({
              type: 'native-select',
              options: [{ label: 'France', value: 'fr', icon: 'flag' }],
            })
          )
        ).rejects.toThrow(/icon/)
      })

      await test.step('APP-PAGES-SELECT-NATIVE-004 + APP-PAGES-SELECT-NATIVE-008: a bound filter offers live values and drives the grid', async () => {
        await startServerWithSchema(boundApp, { adminBootstrap: ADMIN })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        const reads = captureRoleReads(page)
        await page.goto('/roles')
        await expect(page.locator('#roles-grid')).toBeVisible()

        await page.getByLabel('Filter by tier').selectOption('member')
        await expect(page.getByLabel('Filter by tier')).toHaveValue('member')
        expect(await readControlMarkup(page)).not.toContain('/api/admin/roles')

        await expect(async () => {
          expect(reads.some((url) => url.includes('tier=member'))).toBe(true)
        }).toPass(MERGE_WINDOW)
      })

      await test.step('APP-PAGES-SELECT-NATIVE-REGRESSION-2 + APP-PAGES-SELECT-NATIVE-011 + APP-PAGES-SELECT-NATIVE-012 + APP-PAGES-SELECT-NATIVE-013: incoherent native-selects are refused at boot', async () => {
        const options = [{ label: 'Failed', value: 'failed' }]
        await expect(
          startServerWithSchema(withSelect({ type: 'native-select', native: true, options }))
        ).rejects.toThrow(/drop the key/)
        await expect(
          startServerWithSchema(withSelect({ type: 'native-select', searchable: true, options }))
        ).rejects.toThrow(/`type: combobox`/)
        await expect(
          // Re-boot: each refusal is a boot outcome
          startServerWithSchema(
            withSelect({
              type: 'native-select',
              options: [{ label: 'France', value: 'fr', icon: 'flag' }],
            })
          )
        ).rejects.toThrow(/'France'/)
      })

      await test.step('Setup: the native filter beside a themed select', async () => {
        await startServerWithSchema(nativeSelectBesideThemedApp)
        await page.goto('/form')
      })

      await test.step('APP-PAGES-SELECT-NATIVE-009: the choose-an-option verb works, the empty option first', async () => {
        const filter = page.getByLabel('Filter by status')
        await filter.selectOption('succeeded')
        await expect(filter).toHaveValue('succeeded')
        await expect(filter.locator('option').first()).toHaveText('All')
      })

      await test.step('APP-PAGES-SELECT-NATIVE-010: enabled in the first response, no island of its own', async () => {
        const html = await (await page.request.get('/form')).text()
        expect(html).not.toMatch(DISABLED_SELECT_BEFORE_CHOICES)
        await expect(page.locator('[data-island="select"]')).toHaveCount(1)
      })
    }
  )
})
