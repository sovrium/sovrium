/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { waitForIslandReady } from '@/specs/fixtures/island'
import {
  documentScrollDelta,
  expectPopupClearOfTrigger,
  MINIMUM_TARGET_PX,
  popupPlacementAgainst,
  settleOpenPopup,
  visibleBorderedBoxesWithin,
} from '@/specs/helpers/anchored-popup'
import type { AppEncoded } from '@/domain/models/app'
import type { Locator, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Select Component
 *
 */

/** Enough page under the select that a wheel gesture has somewhere to go. */
const tallSelectSchema = (extra: Record<string, unknown>) =>
  ({
    name: 'test-app',
    pages: [
      {
        id: '1',
        name: 'form-page',
        path: '/form',
        components: [
          {
            type: 'select',
            props: { id: 'stage-select', label: 'Stage', className: 'w-80' },
            options: [
              { label: 'Qualification', value: 'qualification' },
              { label: 'Proposal', value: 'proposal' },
              { label: 'Negotiation', value: 'negotiation' },
              { label: 'Closed won', value: 'won' },
            ],
            ...extra,
          },
          {
            type: 'container',
            element: 'div',
            props: { className: 'h-[3000px]' },
            children: [{ type: 'text', element: 'p', content: 'Room to scroll.' }],
          },
        ],
      },
    ],
  }) as AppEncoded

/** The popup that is OPEN: Base UI leaves a shut one mounted and hidden. */
const openPopup = (target: Page) => target.locator('[role="listbox"]:visible').first()

/** The computed `rotate` of a glyph (Tailwind v4 emits rotation there, not in `transform`). */
const chevronRotation = (chevron: Locator): Promise<string> =>
  chevron.evaluate((element) => getComputedStyle(element).rotate)

/** Whether a computed `rotate` leaves the glyph pointing the way it was drawn. */
const isUnturned = (rotation: string): boolean => rotation === 'none' || rotation === '0deg'

test.describe('US-PAGES-FORM-CONTROLS-004: Select Component', () => {
  const selectSchema = {
    name: 'test-app',
    pages: [
      {
        id: '1',
        name: 'form-page',
        path: '/form',
        components: [
          {
            type: 'select',
            props: { id: 'country-select', label: 'Country', placeholder: 'Select a country' },
            options: [
              { label: 'France', value: 'fr', icon: 'flag' },
              { label: 'Germany', value: 'de' },
              { label: 'United Kingdom', value: 'uk' },
              { label: 'Japan', value: 'jp', disabled: true },
            ],
            defaultValue: 'de',
          },
        ],
      },
    ],
  } as const

  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-PAGES-SELECT-001: type: select renders a dropdown trigger showing the selected value',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with a select component with defaultValue "de"
      await startServerWithSchema(selectSchema)

      // WHEN: user navigates to the page
      await page.goto('/form')

      // THEN: the select trigger displays the label for value "de" (Germany)
      const trigger = page.getByRole('combobox', { name: 'Country' })
      await expect(trigger).toBeVisible()
      await expect(trigger).toHaveText(/Germany/)
    }
  )

  test(
    'APP-PAGES-SELECT-002: clicking the trigger opens the options dropdown',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with a select component
      await startServerWithSchema(selectSchema)
      await page.goto('/form')

      // WHEN: user clicks the select trigger
      await page.getByRole('combobox', { name: 'Country' }).click()

      // THEN: the dropdown listbox appears with all enabled options
      await expect(page.getByRole('option', { name: 'France' })).toBeVisible()
      await expect(page.getByRole('option', { name: 'Germany' })).toBeVisible()
      await expect(page.getByRole('option', { name: 'United Kingdom' })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-SELECT-003: selecting an option updates the displayed value',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a select with "Germany" pre-selected
      await startServerWithSchema(selectSchema)
      await page.goto('/form')
      await page.getByRole('combobox', { name: 'Country' }).click()

      // WHEN: user selects "France"
      await page.getByRole('option', { name: 'France' }).click()

      // THEN: the trigger displays "France" and the dropdown closes
      await expect(page.getByRole('combobox', { name: 'Country' })).toHaveText(/France/)
    }
  )

  test(
    'APP-PAGES-SELECT-004: placeholder text is shown when no default value is set',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a select with no defaultValue and a placeholder
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'form-page',
            path: '/form',
            components: [
              {
                type: 'select',
                props: {
                  id: 'size-select',
                  label: 'Size',
                  placeholder: 'Choose a size...',
                },
                options: [
                  { label: 'Small', value: 'sm' },
                  { label: 'Medium', value: 'md' },
                  { label: 'Large', value: 'lg' },
                ],
              },
            ],
          },
        ],
      })

      // WHEN: user navigates to the page
      await page.goto('/form')

      // THEN: the select displays the placeholder text
      await expect(page.getByRole('combobox', { name: 'Size' })).toHaveText(/Choose a size/)
    }
  )

  test(
    'APP-PAGES-SELECT-005: the type-ahead select is type: combobox, filtering options as the reader types',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a type-ahead picker with many options — `type: combobox`, the
      // name shadcn/ui gives a select the reader types into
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
                props: { id: 'lang-select', label: 'Language' },
                options: [
                  { label: 'English', value: 'en' },
                  { label: 'French', value: 'fr' },
                  { label: 'Finnish', value: 'fi' },
                  { label: 'Spanish', value: 'es' },
                ],
              },
            ],
          },
        ],
      })
      await page.goto('/form')

      // WHEN: user opens the select and types "Fr" — into the mounted input,
      // not the placeholder the island replaces; `exact` keeps the mounted
      // control's "Open Language" trigger out of the match
      await waitForIslandReady(page, '[data-island="combobox"]')
      await page.getByRole('combobox', { name: 'Language', exact: true }).click()
      await page.keyboard.type('Fr')

      // THEN: only "French" is shown in the filtered results
      await expect(page.getByRole('option', { name: 'French' })).toBeVisible()
      await expect(page.getByRole('option', { name: 'Spanish' })).toBeHidden()
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-PAGES-SELECT-REGRESSION: user can complete full select workflow',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      await startServerWithSchema(selectSchema)
      await page.goto('/form')

      await test.step('APP-PAGES-SELECT-001: renders with default selected value', async () => {
        await expect(page.getByRole('combobox', { name: 'Country' })).toHaveText(/Germany/)
      })

      await test.step('APP-PAGES-SELECT-002: click opens options dropdown', async () => {
        await page.getByRole('combobox', { name: 'Country' }).click()
        await expect(page.getByRole('option', { name: 'France' })).toBeVisible()
      })

      await test.step('APP-PAGES-SELECT-003: selecting option updates display', async () => {
        await page.getByRole('option', { name: 'United Kingdom' }).click()
        await expect(page.getByRole('combobox', { name: 'Country' })).toHaveText(/United Kingdom/)
      })

      await test.step('APP-PAGES-SELECT-011: the trigger publishes its open state while the chevron stays still', async () => {
        await startServerWithSchema(selectSchema, { reuseIfSame: true })
        await page.goto('/form')
        const trigger = page.getByRole('combobox', { name: 'Country' })
        const chevron = trigger.locator('svg')
        await expect(trigger).toHaveAttribute('aria-expanded', 'false')
        await trigger.click()
        await expect(trigger).toHaveAttribute('aria-expanded', 'true')
        await expect(trigger).toHaveAttribute('data-popup-open', /.*/)
        expect(isUnturned(await chevronRotation(chevron))).toBe(true)
        await page.keyboard.press('Escape')
      })

      // A fresh fixture would invalidate the assertions above, so the two steps below re-boot here,
      // AFTER the click-to-select flow has been asserted.
      await test.step('APP-PAGES-SELECT-004: the placeholder shows when no default value is set', async () => {
        await startServerWithSchema({
          name: 'test-app',
          pages: [
            {
              id: '1',
              name: 'form-page',
              path: '/form',
              components: [
                {
                  type: 'select',
                  props: {
                    id: 'size-select',
                    label: 'Size',
                    placeholder: 'Choose a size...',
                  },
                  options: [
                    { label: 'Small', value: 'sm' },
                    { label: 'Medium', value: 'md' },
                    { label: 'Large', value: 'lg' },
                  ],
                },
              ],
            },
          ],
        })
        await page.goto('/form')
        await expect(page.getByRole('combobox', { name: 'Size' })).toHaveText(/Choose a size/)
      })

      await test.step('APP-PAGES-SELECT-005: a combobox filters options as the reader types', async () => {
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
                  props: { id: 'lang-select', label: 'Language' },
                  options: [
                    { label: 'English', value: 'en' },
                    { label: 'French', value: 'fr' },
                    { label: 'Finnish', value: 'fi' },
                    { label: 'Spanish', value: 'es' },
                  ],
                },
              ],
            },
          ],
        })
        await page.goto('/form')
        await waitForIslandReady(page, '[data-island="combobox"]')
        await page.getByRole('combobox', { name: 'Language', exact: true }).click()
        await page.keyboard.type('Fr')
        // A match staying visible is only half of it — a non-match must go,
        // or "filtering" is indistinguishable from doing nothing.
        await expect(page.getByRole('option', { name: 'French' })).toBeVisible()
        await expect(page.getByRole('option', { name: 'Spanish' })).toBeHidden()
      })

      {
        const { trigger } =
          await test.step('APP-PAGES-SELECT-REGRESSION-2: a reader opens a select, keeps the field and the page, and sees every choice they made', async () => {
            // GIVEN: consolidated configuration from the four @spec tests above
            await startServerWithSchema(tallSelectSchema({ defaultValue: 'proposal' }), {
              freshDatabase: true,
            })
            await page.goto('/form')
            const trigger = page.getByRole('combobox', { name: 'Stage' })

            return { trigger }
          })

        await test.step('APP-PAGES-SELECT-006: the popup opens below the field and the page still scrolls', async () => {
          await trigger.click()
          await expect(openPopup(page)).toBeVisible()
          await settleOpenPopup(openPopup(page))
          const placement = await expectPopupClearOfTrigger(
            trigger,
            openPopup(page),
            "the select's open popup"
          )
          expect(placement.gapBelowTrigger).toBeGreaterThanOrEqual(0)
          const whileOpen = await documentScrollDelta(page, 400)
          await page.keyboard.press('Escape')
          await expect(page.locator('[role="listbox"]:visible')).toHaveCount(0)
          expect(await documentScrollDelta(page, 400)).toBeGreaterThan(0)
          expect(whileOpen).toBeGreaterThan(0)
        })

        await test.step('APP-PAGES-SELECT-007: the popup is as wide as its field and its rows are easy to hit', async () => {
          await page.goto('/form')
          await trigger.click()
          const popup = openPopup(page)
          await expect(popup).toBeVisible()
          const placement = await popupPlacementAgainst(trigger, popup, "the select's open popup")
          expect(placement.popupWidth).toBeGreaterThanOrEqual(placement.triggerWidth)
          const rowHeights = await popup
            .getByRole('option')
            .evaluateAll((nodes) =>
              nodes.map((node) => Math.round(node.getBoundingClientRect().height * 100) / 100)
            )
          expect(rowHeights.filter((height) => height < MINIMUM_TARGET_PX)).toEqual([])
          await page.keyboard.press('Escape')
        })

        await test.step('APP-PAGES-SELECT-008: the combobox draws one border and pins its popup left', async () => {
          await startServerWithSchema(
            tallSelectSchema({ type: 'combobox', searchPlaceholder: 'Search stages' })
          )
          await page.goto('/form')
          const control = page.locator('[data-island="combobox"] [role="group"]').first()
          await expect(control).toBeVisible()
          expect(await visibleBorderedBoxesWithin(page, '[data-island="combobox"]')).toHaveLength(1)
          await page.locator('[data-island="combobox"] input').first().click()
          await expect(openPopup(page)).toBeVisible()
          const placement = await popupPlacementAgainst(control, openPopup(page), 'the combobox')
          expect(Math.abs(placement.leftOffsetPx)).toBeLessThan(placement.triggerWidth / 4)
        })

        await test.step('APP-PAGES-SELECT-009: a multiple select names every choice it was given', async () => {
          await startServerWithSchema(tallSelectSchema({ multiple: true }))
          await page.goto('/form')
          const multi = page.getByRole('combobox', { name: 'Stage' })
          await multi.click()
          const multiPopup = openPopup(page)
          await expect(multiPopup).toBeVisible()
          for (const label of ['Qualification', 'Negotiation']) {
            await multiPopup.getByRole('option', { name: label, exact: true }).first().click()
            await page.waitForTimeout(250)
            // A multiple select keeps its popup open after a pick, which is what
            // makes picking both from one opening the truer gesture.
            await expect(multiPopup).toBeVisible()
          }
          const caption = (await multi.innerText()).trim()
          expect(caption).toContain('Qualification')
          expect(caption).toContain('Negotiation')
        })
      }

      {
        await test.step('APP-PAGES-SELECT-REGRESSION-3: an author is told at boot when a key asks for a control nothing renders — APP-PAGES-SELECT-010: chips on a select is refused, naming type: combobox', async () => {
          await expect(
            startServerWithSchema(tallSelectSchema({ multiple: true, chips: true }), {
              freshDatabase: true,
            })
          ).rejects.toThrow(/`chips`[\s\S]*`type: combobox`/)
        })

        await test.step('APP-PAGES-SELECT-015: clearable on a select is refused at boot, naming the rule that now decides', async () => {
          await expect(
            startServerWithSchema(carrierApp(GROUPED_CARRIERS, { clearable: true }))
          ).rejects.toThrow(/`clearable` has been removed[\s\S]*required/)
        })
      }

      {
        // ── Story: APP-PAGES-SELECT-GROUP-REGRESSION (-012, -013, -014)
        await test.step('APP-PAGES-SELECT-GROUP-REGRESSION: a warehouse clerk picks a carrier from grouped options, then clears the choice — APP-PAGES-SELECT-013: an interrupted group is drawn twice', async () => {
          await startServerWithSchema(
            carrierApp([
              { label: 'La Poste Colissimo', value: 'colissimo', group: 'Domestic' },
              { label: 'DHL Express', value: 'dhl', group: 'International' },
              { label: 'Chronopost', value: 'chronopost', group: 'Domestic' },
            ]),
            { freshDatabase: true }
          )
          const listbox = await openCarriers(page)
          await expect(listbox.getByRole('group', { name: 'Domestic' })).toHaveCount(2)
        })

        await test.step('APP-PAGES-SELECT-012: the carriers are grouped under their labels', async () => {
          await startServerWithSchema(carrierApp(GROUPED_CARRIERS))
          const listbox = await openCarriers(page)
          await expect(
            listbox.getByRole('group', { name: 'Domestic' }).getByRole('option')
          ).toHaveText(['La Poste Colissimo', 'Chronopost'])
          await listbox
            .getByRole('group', { name: 'International' })
            .getByRole('option', { name: 'UPS Standard' })
            .click()
          await expect(page.getByRole('combobox', { name: 'Carrier' })).toHaveText(/UPS Standard/)
        })

        await test.step('APP-PAGES-SELECT-014: the choice is cleared, and a required field draws no clear control', async () => {
          const clear = page.getByRole('button', { name: /clear/i })
          await clear.click()
          await expect(page.getByRole('combobox', { name: 'Carrier' })).toHaveText(
            /Choose a carrier/
          )
          await expect(clear).toHaveCount(0)
          await startServerWithSchema(
            dispatchApp({
              type: 'field',
              fieldLabel: 'Warehouse',
              required: true,
              children: [
                {
                  type: 'select',
                  props: { id: 'warehouse-select', placeholder: 'Choose a warehouse' },
                  options: WAREHOUSES,
                },
              ],
            })
          )
          await page.goto('/shipping')
          const warehouse = page.getByRole('combobox', { name: 'Warehouse' })
          await expect(page.locator('[data-island="select"][data-island-ready]')).toHaveCount(2)
          await warehouse.click()
          await page.getByRole('option', { name: 'Lyon' }).click()
          await expect(warehouse).toHaveText(/Lyon/)
          await expect(clear).toHaveCount(0)
        })

        await test.step('APP-PAGES-SELECT-016: one select is made compact through its own classes.parts.trigger', async () => {
          await startServerWithSchema(compactToolbarApp)
          await page.goto('/dispatch')
          await waitForIslandReady(page)
          const status = page.getByRole('combobox', { name: 'Status' })
          await expect(status).toHaveCSS('height', '28px')
          await expect(status).toHaveCSS('font-size', '12px')
          await expect(page.getByRole('combobox', { name: 'Carrier' })).toHaveCSS('height', '32px')
          await status.click()
          await page.getByRole('option', { name: 'Shipped', exact: true }).click()
          await expect(status).toHaveText(/Shipped/)
        })
      }
    }
  )

  // ==========================================================================
  // THE OPEN FORM OF A SELECT
  //
  // The open form is the `select` island's, and it ships in every app that writes `type: 'select'`.
  // So it is asserted HERE, on a plain page with no console around it, and the console specs
  // (`ADMIN-DESIGN-SYSTEM-146` … `-152`) assert it again on two console surfaces.
  //
  // The popup opens below its trigger, the page still scrolls, the popup is as wide as the field,
  // the type-ahead control draws one border and opens on the same edge, and a `multiple` select
  // names every pick.
  // ==========================================================================

  // The page's scroll with the select shut is the control for its scroll with it open, and is
  // asserted.
  test(
    'APP-PAGES-SELECT-006: an open select popup sits below its trigger and leaves the page scrollable',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with a select and room underneath it
      await startServerWithSchema(tallSelectSchema({ defaultValue: 'proposal' }))
      await page.goto('/form')

      // WHEN: the reader opens it
      const trigger = page.getByRole('combobox', { name: 'Stage' })
      await trigger.click()
      const popup = openPopup(page)
      await expect(popup).toBeVisible()
      await settleOpenPopup(popup)

      // THEN: the field they were setting is still readable, and below the
      // popup rather than under it. Base UI's `alignItemWithTrigger` defaults
      // to `true` and deliberately overlaps the trigger so the selected option
      // lands on the value text; `<Select.Positioner sideOffset={4}>` opts out
      // of nothing, so the default has to be turned off by name.
      const placement = await expectPopupClearOfTrigger(trigger, popup, "the select's open popup")
      expect(
        placement.gapBelowTrigger,
        `the popup opened ${String(placement.gapBelowTrigger)} px from the trigger's bottom edge`
      ).toBeGreaterThanOrEqual(0)

      // AND: the page still answers a wheel, with the same gesture proving the
      // probe once the popup is shut. `Select.Root`'s `modal` prop defaults to
      // `true`, which by its own doc comment locks document scroll — a dialog's
      // contract on a dropdown.
      const whileOpen = await documentScrollDelta(page, 400)
      await page.keyboard.press('Escape')
      await expect(page.locator('[role="listbox"]:visible')).toHaveCount(0)
      const whileClosed = await documentScrollDelta(page, 400)
      expect(
        whileClosed,
        'the page did not scroll with every popup shut — the wheel probe reads nothing'
      ).toBeGreaterThan(0)
      expect(
        whileOpen,
        `the page scrolled ${String(whileOpen)} px with a select open, against ` +
          `${String(whileClosed)} px with it shut`
      ).toBeGreaterThan(0)
    }
  )

  // An open list is at least as wide as the field it hangs off.
  test(
    'APP-PAGES-SELECT-007: an open select popup takes the width of its own field and draws options that are easy to hit',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a select whose longest label is far shorter than the field
      await startServerWithSchema(tallSelectSchema({ defaultValue: 'proposal' }))
      await page.goto('/form')

      // WHEN: the popup is open
      const trigger = page.getByRole('combobox', { name: 'Stage' })
      await trigger.click()
      const popup = openPopup(page)
      await expect(popup).toBeVisible()

      // THEN: it is not narrower than the field it hangs off. Base UI publishes
      // the anchor's width as `--anchor-width` on the positioner, so the recipe
      // has the number without measuring anything itself.
      const placement = await popupPlacementAgainst(trigger, popup, "the select's open popup")
      expect(
        placement.popupWidth,
        `the popup is ${String(placement.popupWidth)} px wide under a ` +
          `${String(placement.triggerWidth)} px field`
      ).toBeGreaterThanOrEqual(placement.triggerWidth)

      // AND: an option is a target a reader can hit: at least the 24 px WCAG
      // 2.5.8 asks for (see `MINIMUM_TARGET_PX`).
      const rowHeights = await popup
        .getByRole('option')
        .evaluateAll((nodes) =>
          nodes.map((node) => Math.round(node.getBoundingClientRect().height * 100) / 100)
        )
      expect(rowHeights, 'the popup drew no option rows at all').not.toHaveLength(0)
      const cramped = rowHeights.filter((height) => height < MINIMUM_TARGET_PX)
      expect(
        cramped,
        `option rows shorter than ${String(MINIMUM_TARGET_PX)} px: ${cramped.join(', ')}`
      ).toEqual([])
    }
  )

  // The type-ahead control draws one border and opens on its own left edge. The plain select does
  // both, and both are asserted first as the controls.
  test(
    'APP-PAGES-SELECT-008: a combobox draws one border and pins its popup to the left edge, as the select does',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN — THE PLAIN SELECT FIRST, AS THE CONTROL. The plain and the type-ahead control share
      // one UX, so the plain half is the target rather than a number written down here.
      await startServerWithSchema(tallSelectSchema({ defaultValue: 'proposal' }))
      await page.goto('/form')
      const plainTrigger = page.getByRole('combobox', { name: 'Stage' })
      expect(
        await visibleBorderedBoxesWithin(page, '[data-island="select"]'),
        'the plain select draws more than one visible border, so "one border" says nothing'
      ).toHaveLength(1)
      await plainTrigger.click()
      await expect(openPopup(page)).toBeVisible()
      // Measured at rest: shadcn's open animation zooms the popup in from 95 %.
      await settleOpenPopup(openPopup(page))
      const plain = await popupPlacementAgainst(plainTrigger, openPopup(page), 'the plain select')

      // The plain popup's offset is the TARGET, measured rather than written
      // down: it varies with the field, because `alignItemWithTrigger` lines the selected option's
      // TEXT up with the value text and the popup's own padding moves with the recipe. An absolute
      // `0` would fail a correct implementation.
      //
      // It still has to be LEFT-PINNED for the comparison to mean anything — a
      // centred plain popup would make "the same as the plain one" satisfiable
      // by two centred popups, which is what this criterion excludes.
      expect(
        Math.abs(plain.leftOffsetPx),
        `the plain select's own popup is ${String(plain.leftOffsetPx)} px off a ` +
          `${String(plain.triggerWidth)} px control, so it is not left-pinned and cannot stand ` +
          'as the target'
      ).toBeLessThan(plain.triggerWidth / 4)

      // WHEN: the same options are declared as a `combobox`, the type-ahead
      // half of the same control
      await startServerWithSchema(
        tallSelectSchema({ type: 'combobox', searchPlaceholder: 'Search stages' })
      )
      await page.goto('/form')
      const control = page.locator('[data-island="combobox"] [role="group"]').first()
      await expect(control).toBeVisible()

      // THEN: it draws one visible border too — on shadcn/ui's InputGroup
      // (`data-slot="input-group"`). The input group paints its own, so the `<input>` inside it
      // must not paint a second.
      const searchable = await visibleBorderedBoxesWithin(page, '[data-island="combobox"]')
      expect(searchable, 'the combobox draws more than one visible border').toHaveLength(1)
      await expect(page.locator('[data-island="combobox"] [data-slot="input-group"]')).toHaveCount(
        1
      )

      // AND: its popup lands on the same edge. Base UI's `align` defaults to
      // `'center'`, which would open the list mid-width under a control it belongs to.
      await page.locator('[data-island="combobox"] input').first().click()
      await expect(openPopup(page)).toBeVisible()
      await settleOpenPopup(openPopup(page))
      const placement = await popupPlacementAgainst(control, openPopup(page), 'the combobox')
      expect(
        Math.abs(placement.leftOffsetPx),
        `the combobox popup opened ${String(placement.leftOffsetPx)} px inside its control's ` +
          `left edge, against ${String(plain.leftOffsetPx)} px for the plain half of the same control`
      ).toBeLessThanOrEqual(Math.abs(plain.leftOffsetPx) + 2)
    }
  )

  // The closed trigger names both picks. The control is inside the assertion: the first pick has to
  // survive the second, and a single-select cannot make it do so.
  test(
    'APP-PAGES-SELECT-009: multiple: true names every chosen option in the closed trigger',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a select declared `multiple`
      await startServerWithSchema(tallSelectSchema({ multiple: true }))
      await page.goto('/form')

      // WHEN: the reader opens the control ONCE and picks two options from the
      // menu in front of them.
      //
      // Both picks come out of one opening deliberately. Reopening between them
      // also reaches two choices, and would pass against a control that shut
      // itself after every pick — which is exactly the single-select behaviour
      // this criterion exists to tell `multiple` apart from. `Select.Root` calls
      // `setOpen(false)` only on its single-select branch, so the menu staying
      // open IS the shape of a working `multiple`.
      const trigger = page.getByRole('combobox', { name: 'Stage' })
      await trigger.click()
      const popup = openPopup(page)
      await expect(popup).toBeVisible()
      for (const label of ['Qualification', 'Negotiation']) {
        await popup.getByRole('option', { name: label, exact: true }).first().click()
        await page.waitForTimeout(250)
        // AND the menu is still there to pick from. Asserted inside the loop:
        // a control that shut on the first pick leaves the second `click()`
        // timing out on an invisible option, and a timeout reads as the option
        // being missing rather than as the menu having closed under it.
        await expect(
          popup,
          `the menu closed after picking "${label}" — a multiple select keeps it open`
        ).toBeVisible()
      }
      await page.keyboard.press('Escape')
      await expect(page.locator('[role="listbox"]:visible')).toHaveCount(0)

      // THEN: both are named in the closed control. A `multiple` that never reached `Select.Root`
      // would let the second pick replace the first, and an author who declared a multi-select
      // would get a single one.
      //
      // The selected set renders as ONE joined label, comma separated: it is
      // what Base UI's own `resolveMultipleLabels` produces, and it keeps the
      // trigger a single-line `h-9` field.
      const caption = (await trigger.innerText()).trim()
      expect(caption, `the closed trigger reads "${caption}" after two picks`).toContain(
        'Qualification'
      )
      expect(caption, `the closed trigger reads "${caption}" after two picks`).toContain(
        'Negotiation'
      )
    }
  )

  // ── THE CHIP SURFACE BELONGS TO THE COMBOBOX ─────────────────────────
  //
  // `APP-PAGES-SELECT-009` above holds `multiple` on the PLAIN control, which names its set in the
  // closed trigger. Drawing the set as removable chips inside an input is the type-ahead control's
  // surface — shadcn/ui's Combobox with multiple selection — and is `type: combobox` with
  // `multiple` (`APP-PAGES-COMBOBOX-010..012`). A `select` has no input to draw chips in, so an
  // author writing `chips` on one is asking for the other control, and is told which.
  //
  // A generic "Unknown property 'chips' on component type 'select'" would not do: it names no type
  // to use instead.
  test(
    'APP-PAGES-SELECT-010: chips on a select is refused at boot, naming type: combobox',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a multiple select asked to draw its choices as chips — a
      // surface only the type-ahead control has
      const selectWithChips = tallSelectSchema({ multiple: true, chips: true })

      // WHEN: the app boots
      const boot = startServerWithSchema(selectWithChips)

      // THEN: the boot fails, naming the key and the type that carries it, so
      // one rename of `type` is the whole fix
      await expect(boot, 'a select declaring chips boots, or names no replacement').rejects.toThrow(
        /`chips`[\s\S]*`type: combobox`/
      )
    }
  )

  // A select trigger carries a chevron. In shadcn/ui's `SelectTrigger` it is a
  // STILL glyph (`ChevronDownIcon`, no rotation, no transition): the open state
  // is carried by the trigger itself — `aria-expanded` for assistive
  // technology, `data-popup-open` for styling — and by the popup the reader is
  // looking at. A chevron that turned would be a Sovrium addition to that anatomy.
  //
  // READ `rotate`, NOT `transform`. Tailwind v4 emits `rotate: 180deg` as its
  // own declaration, so `transform` computes to `none` either way — a
  // transform read would pass against a chevron that DID turn.
  //
  // The two readings are taken from the SAME element before and after
  // opening, with the state change asserted in between, so "unturned in both"
  // is a statement about two different states rather than one state read twice.
  test(
    'APP-PAGES-SELECT-011: the trigger publishes its open state while the chevron stays a still glyph',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page carrying one plain select, shut
      await startServerWithSchema(selectSchema)
      await page.goto('/form')

      const trigger = page.getByRole('combobox', { name: 'Country' })
      await expect(trigger).toBeVisible()
      await expect(trigger).toHaveAttribute('data-slot', 'select-trigger')

      // The chevron really is there. Without this the rotation reads below
      // would throw on a missing element rather than report on the glyph.
      const chevron = trigger.locator('svg')
      await expect(chevron).toBeAttached()

      // CONTROL: the popup is shut, and the trigger says so.
      await expect(trigger).toHaveAttribute('aria-expanded', 'false')
      await expect(trigger).not.toHaveAttribute('data-popup-open', /.*/)
      const closedRotation = await chevronRotation(chevron)

      // WHEN: the operator opens the popup
      await trigger.click()
      await expect(page.locator('[role="listbox"]:visible').first()).toBeVisible()

      // THEN: the trigger carries the open state …
      await expect(trigger).toHaveAttribute('aria-expanded', 'true')
      await expect(trigger).toHaveAttribute('data-popup-open', /.*/)

      // … and the chevron is the same still glyph in both states.
      expect(isUnturned(closedRotation), `closed chevron reads rotate: ${closedRotation}`).toBe(
        true
      )
      const openRotation = await chevronRotation(chevron)
      expect(isUnturned(openRotation), `open chevron reads rotate: ${openRotation}`).toBe(true)
    }
  )
})

// ── Option groups and a clear control ─
//
// An option may declare a `group` (Reference: shadcn/ui Select, its SelectGroup and SelectLabel),
// and the select draws a clear control where nothing requires a value. A group is read as ARIA
// `group` named by its label inside the listbox.

/** A shipping form whose carrier select carries the given options and keys. */
const carrierApp = (options: readonly unknown[], extra: Record<string, unknown> = {}) => ({
  name: 'test-app',
  pages: [
    {
      id: '1',
      name: 'shipping',
      path: '/shipping',
      meta: { lang: 'en-US', title: 'Shipping', description: 'Ship an order' },
      components: [
        {
          type: 'select',
          props: { id: 'carrier-select', label: 'Carrier', placeholder: 'Choose a carrier' },
          options,
          ...extra,
        },
      ],
    },
  ],
})

const GROUPED_CARRIERS = [
  { label: 'La Poste Colissimo', value: 'colissimo', group: 'Domestic' },
  { label: 'Chronopost', value: 'chronopost', group: 'Domestic' },
  { label: 'DHL Express', value: 'dhl', group: 'International' },
  { label: 'UPS Standard', value: 'ups', group: 'International' },
] as const

const WAREHOUSES = [
  { label: 'Lyon', value: 'lyon' },
  { label: 'Lille', value: 'lille' },
] as const

/**
 * A dispatch form: the carrier select, which nothing requires, and `beside`,
 * a second control on the same page.
 */
const dispatchApp = (beside: Record<string, unknown>) => ({
  name: 'test-app',
  pages: [
    {
      id: '1',
      name: 'shipping',
      path: '/shipping',
      meta: { lang: 'en-US', title: 'Shipping', description: 'Ship an order' },
      components: [
        {
          type: 'select',
          props: { id: 'carrier-select', label: 'Carrier', placeholder: 'Choose a carrier' },
          options: GROUPED_CARRIERS,
        },
        beside,
      ],
    },
  ],
})

const openCarriers = async (page: Page) => {
  await page.goto('/shipping')
  await page.getByRole('combobox', { name: 'Carrier' }).click()
  await expect(page.getByRole('listbox')).toBeVisible()
  return page.getByRole('listbox')
}

test.describe('US-PAGES-FORM-CONTROLS-004: option groups and a clear control', () => {
  test(
    'APP-PAGES-SELECT-012: options sharing a group are listed together under that group label',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: Four carriers, two domestic and two international
      await startServerWithSchema(carrierApp(GROUPED_CARRIERS))

      // WHEN: The reader opens the carrier list
      const listbox = await openCarriers(page)

      // THEN: Each group is named by its label and holds its own carriers
      const domestic = listbox.getByRole('group', { name: 'Domestic' })
      const international = listbox.getByRole('group', { name: 'International' })
      await expect(domestic.getByRole('option')).toHaveText(['La Poste Colissimo', 'Chronopost'])
      await expect(international.getByRole('option')).toHaveText(['DHL Express', 'UPS Standard'])

      // AND: A group label is not an option the reader can pick
      await expect(listbox.getByRole('option', { name: 'Domestic' })).toHaveCount(0)

      // WHEN: An option inside a group is picked
      await international.getByRole('option', { name: 'DHL Express' }).click()

      // THEN: It is selected like any option
      await expect(page.getByRole('combobox', { name: 'Carrier' })).toHaveText(/DHL Express/)
    }
  )

  test(
    'APP-PAGES-SELECT-013: only consecutive options with the same group form one group, so a group interrupted by another is drawn twice',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: Carriers written in an order that interrupts the domestic run
      await startServerWithSchema(
        carrierApp([
          { label: 'La Poste Colissimo', value: 'colissimo', group: 'Domestic' },
          { label: 'DHL Express', value: 'dhl', group: 'International' },
          { label: 'Chronopost', value: 'chronopost', group: 'Domestic' },
        ])
      )

      // WHEN: The reader opens the carrier list
      const listbox = await openCarriers(page)

      // THEN: The options keep the order they were written in, in three groups
      await expect(listbox.getByRole('option')).toHaveText([
        'La Poste Colissimo',
        'DHL Express',
        'Chronopost',
      ])
      await expect(listbox.getByRole('group')).toHaveCount(3)
      await expect(listbox.getByRole('group', { name: 'Domestic' })).toHaveCount(2)
    }
  )

  test(
    'APP-PAGES-SELECT-014: a select draws a clear control once a value is chosen, which returns it to its placeholder, unless its field is required',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: A carrier select nothing requires, beside a warehouse select in
      // a field marked required; neither declares anything about clearing
      await startServerWithSchema(
        dispatchApp({
          type: 'field',
          fieldLabel: 'Warehouse',
          required: true,
          children: [
            {
              type: 'select',
              props: { id: 'warehouse-select', placeholder: 'Choose a warehouse' },
              options: WAREHOUSES,
            },
          ],
        })
      )
      await page.goto('/shipping')
      const carrier = page.getByRole('combobox', { name: 'Carrier' })
      const warehouse = page.getByRole('combobox', { name: 'Warehouse' })
      const clear = page.getByRole('button', { name: /clear/i })

      // THEN: With nothing chosen there is nothing to clear — read once both
      // islands have mounted, since the server-rendered select draws no control
      // either way
      await expect(page.locator('[data-island="select"][data-island-ready]')).toHaveCount(2)
      await expect(clear).toHaveCount(0)

      // WHEN: The reader picks a warehouse, in the required field
      await warehouse.click()
      await page.getByRole('option', { name: 'Lyon' }).click()
      await expect(warehouse).toHaveText(/Lyon/)

      // THEN: No clear control is drawn: a required field cannot be emptied
      await expect(clear).toHaveCount(0)

      // WHEN: The reader picks a carrier, which nothing requires
      await carrier.click()
      await page.getByRole('option', { name: 'Chronopost' }).click()
      await expect(carrier).toHaveText(/Chronopost/)

      // THEN: One clear control appears; pressing it empties the carrier alone
      await expect(clear).toHaveCount(1)
      await clear.click()
      await expect(carrier).toHaveText(/Choose a carrier/)
      await expect(warehouse).toHaveText(/Lyon/)
      await expect(clear).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-SELECT-015: clearable on a select is refused at boot, naming the rule that now decides',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: A carrier select still declaring clearable
      // WHEN: The config is validated
      // THEN: It is refused, and the message says when a clear control is drawn
      await expect(
        startServerWithSchema(carrierApp(GROUPED_CARRIERS, { clearable: true }))
      ).rejects.toThrow(/`clearable` has been removed[\s\S]*required/)
    }
  )

  test(
    'APP-PAGES-SELECT-016: should make one select compact through its own classes.parts.trigger and leave the other selects at their height',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a dispatch toolbar with a compact status filter beside a carrier
      // select of the ordinary height
      await startServerWithSchema(compactToolbarApp)
      await page.goto('/dispatch')
      await waitForIslandReady(page)

      // WHEN: the toolbar is drawn
      const status = page.getByRole('combobox', { name: 'Status' })
      const carrier = page.getByRole('combobox', { name: 'Carrier' })

      // THEN: the status trigger is 28 px tall (h-7), set in the extra-small text
      await expect(status).toHaveCSS('height', '28px')
      await expect(status).toHaveCSS('font-size', '12px')

      // AND: the carrier select keeps the ordinary trigger height: the class
      // reached that one select and no other
      await expect(carrier).toHaveCSS('height', '32px')

      // AND: the compact trigger still opens its list and takes a pick
      await status.click()
      await page.getByRole('option', { name: 'Shipped', exact: true }).click()
      await expect(status).toHaveText(/Shipped/)
    }
  )
})

/** A dispatch toolbar: a compact status filter beside an ordinary carrier select. */
const compactToolbarApp = {
  name: 'test-app',
  pages: [
    {
      id: '1',
      name: 'dispatch',
      path: '/dispatch',
      components: [
        {
          type: 'select',
          classes: { parts: { trigger: 'h-7 text-xs' } },
          props: { id: 'status-filter', name: 'status', label: 'Status' },
          options: [
            { label: 'Pending', value: 'pending' },
            { label: 'Shipped', value: 'shipped' },
          ],
        },
        {
          type: 'select',
          props: { id: 'carrier', name: 'carrier', label: 'Carrier' },
          options: [
            { label: 'La Poste Colissimo', value: 'colissimo' },
            { label: 'Chronopost', value: 'chronopost' },
          ],
        },
      ],
    },
  ],
} as unknown as AppEncoded
