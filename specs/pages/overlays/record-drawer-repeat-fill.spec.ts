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
 * E2E Tests for what a drawer `repeat` copy fills OUTSIDE its text: the click
 * destinations and the island props of the elements it copies.
 *
 * Source: docs/user-stories/as-developer/pages/overlays/record-drawer-repeat-fill.md
 *   → US-PAGES-OVERLAYS-RECORD-DRAWER-REPEAT-FILL
 * Schema: src/domain/models/app/pages/components/component-types/overlays/drawer.ts
 *
 * Why a file of its own: US-PAGES-OVERLAYS-009, whose `repeat` criteria live in
 * `record-drawer.spec.ts`, is at its criteria cap, so this sub-story holds the
 * criteria and the spec file follows the story's path. The ids stay in the
 * `REPEAT` family they extend.
 *
 * A copy is built in the browser, from a slot the server drew before it knew the
 * record. `-REPEAT-007` fills every `data-*` attribute of a copy as a plain
 * value; two kinds of attribute are not plain values, and these criteria hold
 * them to what they are: a click destination is an address, and an island's
 * props attribute is a structured value.
 */

/** Create one record on the plain (no-auth) example app; returns its id. */
async function seedRecord(
  page: Page,
  table: string,
  data: Record<string, unknown>
): Promise<string> {
  const created = await page.request.post(`/api/tables/${table}/records`, { data })
  const body = (await created.json()) as { id?: string | number }
  return String(body.id)
}

/**
 * Two steps for `-REPEAT-013` and `-REPEAT-014`, each holding the three kinds of
 * value a copy may be asked to place somewhere other than plain text:
 *
 *  - `link`, an ADDRESS. `fetch` holds a page of this app (`/plain`, which the
 *    app below serves), `save` holds an address on no web scheme at all
 *    (`about:blank#step`). The second is a benign marker: followed, it would
 *    only blank the tab, which is exactly what makes "the click went nowhere"
 *    observable without anything else running.
 *  - `hint`, a LABEL that carries double quotes. The second one is shaped like
 *    the rest of a props object, so a fill that splices text into the props'
 *    JSON instead of setting a value reads it as a second key and shows `prêt`.
 *  - `label`, a label that is written like markup. Shown as written, it is the
 *    literal text `<em>urgent</em>`; read as markup, it becomes an `em` element.
 */
const FILL_STEPS = [
  { name: 'fetch', link: '/plain', hint: 'Dites "bonjour"', label: 'à relire' },
  {
    name: 'save',
    link: 'about:blank#step',
    hint: 'prêt","floatingSide":"left',
    label: '<em>urgent</em>',
  },
]

/**
 * The `repeat` shape of `record-drawer.spec.ts` with, in every copy, a button
 * whose click destination is the element's `link` and a tooltip whose content
 * and trigger read the element, plus the list a reader opens a run from.
 */
const repeatFillApp = {
  name: 'record-drawer-repeat-fill-app',
  tables: [
    {
      name: 'runs',
      fields: [
        { name: 'name', type: 'single-line-text' },
        { name: 'steps', type: 'json' },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [
    {
      id: 'board',
      name: 'board',
      path: '/board',
      meta: { lang: 'fr-FR', title: 'Exécutions' },
      components: [
        // The list a reader opens a run from. `-REPEAT-014` opens the drawer from
        // it twice: the second time the run is already known when the slot is
        // drawn, which is when the islands inside its copies mount.
        {
          type: 'table',
          props: { id: 'run-grid' },
          dataSource: { table: 'runs' },
          columns: [{ field: 'name', label: 'Exécution' }],
          onRowClick: { action: 'openSheet', component: 'run-detail' },
        },
        {
          type: 'sheet',
          id: 'run-detail',
          dataSource: { table: 'runs' },
          canEdit: false,
          recordFields: [{ name: 'name', type: 'single-line-text' }],
          children: [
            {
              type: 'container',
              element: 'section',
              props: { 'aria-label': 'Étapes' },
              repeat: { record: 'steps' },
              children: [
                { type: 'text', element: 'h3', content: '$record.name' },
                {
                  type: 'button',
                  props: {},
                  interactions: { click: { navigate: '$record.link' } },
                  children: ['Ouvrir $record.name'],
                },
                {
                  type: 'tooltip',
                  props: { tooltipContent: '$record.hint', tooltipDelay: 0 },
                  children: [{ type: 'text', element: 'span', content: 'Note $record.label' }],
                },
              ],
            },
          ],
        },
      ],
    },
    {
      id: 'plain',
      name: 'plain',
      path: '/plain',
      meta: { lang: 'fr-FR', title: 'Étape' },
      components: [{ type: 'text', element: 'h1', content: 'Détail de l’étape' }],
    },
  ],
} as const

test.describe('US-PAGES-OVERLAYS-RECORD-DRAWER-REPEAT-FILL: what a repeat copy fills outside its text', () => {
  /**
   * `-REPEAT-013` — a copy's click destination is an address, and a copy fills
   * it the way every other place a record value opens is filled.
   *
   * `-REPEAT-007` fills every `data-*` attribute of a copy as a plain value. Two
   * of them are not plain values: `data-click-navigate` and
   * `data-click-open-url` are where the page's click handler sends the reader.
   * Everywhere else a record value that HOLDS a whole address is held to one
   * rule (a page of this app, a stored file, a web address on another site;
   * nothing else), so a copy is held to it too, and a value the rule refuses is
   * written as nothing. The page's click handler, in turn, follows nothing that
   * is not a site path or a web address, whatever filled it
   * (`APP-PAGES-INTERACTION-CLICK-018`).
   *
   * Asserted on the attribute first and on the click second: the attribute is
   * what the fill wrote, the click is what the reader gets.
   */
  test(
    'APP-PAGES-RECORD-DRAWER-REPEAT-013: inside a copy a click destination is filled only with an address the address rule accepts, and is empty otherwise',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a run whose first step links to a page of the app and whose
      // second step holds an address on no web scheme
      await startServerWithSchema(repeatFillApp)
      const id = await seedRecord(page, 'runs', { name: 'nightly', steps: FILL_STEPS })

      // WHEN: the drawer opens on that run
      await page.goto(`/board?record=${id}`)
      const drawer = page.getByRole('dialog')
      await expect(drawer).toContainText('nightly')
      const rail = drawer.getByRole('region', { name: 'Étapes' })
      const openFetch = rail.getByRole('button', { name: 'Ouvrir fetch' })
      const openSave = rail.getByRole('button', { name: 'Ouvrir save' })

      // THEN: the page address fills its copy's destination (the positive
      // control: without it, an empty attribute would also mean "never filled")
      await expect(openFetch).toHaveAttribute('data-click-navigate', '/plain')

      // AND: the address on no web scheme fills nothing
      await expect(openSave).toHaveAttribute('data-click-navigate', '')

      // WHEN: the reader presses the second step's button
      const visited: string[] = []
      page.on('framenavigated', (frame) => {
        if (frame === page.mainFrame()) visited.push(frame.url())
      })
      await openSave.click()

      // THEN: the drawer is still open on the same page, and the tab went nowhere
      // — the first step's button still answers, which it could not on a blank tab
      await expect(openFetch).toBeVisible()
      await openFetch.click()
      await expect(page).toHaveURL(/\/plain$/)
      expect(visited.some((url) => url.startsWith('about:'))).toBe(false)
    }
  )

  /**
   * `-REPEAT-014` — an island's props inside a copy are values, never text.
   *
   * An island inside a copy reads its props from one attribute holding them as
   * JSON. Filled as TEXT, a value holding a double quote ends the string it was
   * put in, and what follows is read as more props. Filled per VALUE (the props
   * read, each string filled, the props written back), the value stays one
   * string whatever it holds. A prop whose value the island draws as markup
   * (`childrenHtml`, the trigger of a tooltip that wraps authored content) takes
   * a record value as text inside that markup, never as markup of its own: the
   * author wrote the markup, the record supplies words.
   */
  test(
    'APP-PAGES-RECORD-DRAWER-REPEAT-014: inside a copy an island prop is filled as a value, so quotes stay in the string and a record value inside markup stays text',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a run whose steps carry tooltip texts with double quotes in them,
      // and a label written like markup
      await startServerWithSchema(repeatFillApp)
      await seedRecord(page, 'runs', { name: 'nightly', steps: FILL_STEPS })

      // WHEN: the reader opens the run from the list, closes it, and opens it
      // again
      await page.goto('/board')
      const row = page.getByRole('cell', { name: 'nightly' })
      const drawer = page.getByRole('dialog')
      await row.click()
      await expect(drawer).toContainText('nightly')
      await page.keyboard.press('Escape')
      await expect(drawer).toHaveCount(0)
      await row.click()
      await expect(drawer).toContainText('nightly')
      const rail = drawer.getByRole('region', { name: 'Étapes' })
      await expect(rail.getByRole('heading', { level: 3 })).toHaveCount(2)

      // THEN: each copy's tooltip trigger shows its label as written — the
      // markup-shaped one as the literal text, with no element made of it
      const fetchTrigger = rail.getByText('Note à relire', { exact: true })
      const saveTrigger = rail.getByText('Note <em>urgent</em>', { exact: true })
      await expect(fetchTrigger).toBeVisible()
      await expect(saveTrigger).toBeVisible()
      await expect(rail.locator('em')).toHaveCount(0)

      // AND: the first tooltip shows its text with the quotes in it
      await fetchTrigger.hover()
      await expect(page.getByText('Dites "bonjour"', { exact: true })).toBeVisible()

      // AND: the second tooltip shows its whole text: no part of it was read as
      // another prop, so nothing is cut at the quote
      await page.mouse.move(0, 0)
      await saveTrigger.hover()
      await expect(page.getByText('prêt","floatingSide":"left', { exact: true })).toBeVisible()
      await expect(page.getByText('prêt', { exact: true })).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-REPEAT-FILL-REGRESSION: a reader opens a run whose steps hold a page address, an address on no web scheme, quoted texts and a markup-like label, and each lands as what it is',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // One boot serves both steps: they read the same app and the same run.
      await startServerWithSchema(repeatFillApp)
      const id = await seedRecord(page, 'runs', { name: 'nightly', steps: FILL_STEPS })
      const drawer = page.getByRole('dialog')
      const rail = drawer.getByRole('region', { name: 'Étapes' })

      // First, the list: the second opening is when the copies' islands mount.
      await test.step('APP-PAGES-RECORD-DRAWER-REPEAT-014: inside a copy an island prop is filled as a value', async () => {
        await page.goto('/board')
        const row = page.getByRole('cell', { name: 'nightly' })
        await row.click()
        await expect(drawer).toContainText('nightly')
        await page.keyboard.press('Escape')
        await expect(drawer).toHaveCount(0)
        await row.click()
        await expect(rail.getByRole('heading', { level: 3 })).toHaveCount(2)
        const fetchTrigger = rail.getByText('Note à relire', { exact: true })
        const saveTrigger = rail.getByText('Note <em>urgent</em>', { exact: true })
        await expect(saveTrigger).toBeVisible()
        await expect(rail.locator('em')).toHaveCount(0)
        await fetchTrigger.hover()
        await expect(page.getByText('Dites "bonjour"', { exact: true })).toBeVisible()
        await page.mouse.move(0, 0)
        await saveTrigger.hover()
        await expect(page.getByText('prêt","floatingSide":"left', { exact: true })).toBeVisible()
      })

      // Last, the address: it ends on another page.
      await test.step('APP-PAGES-RECORD-DRAWER-REPEAT-013: inside a copy a click destination is filled only with an address the address rule accepts', async () => {
        await page.goto(`/board?record=${id}`)
        await expect(drawer).toContainText('nightly')
        const openFetch = rail.getByRole('button', { name: 'Ouvrir fetch' })
        const openSave = rail.getByRole('button', { name: 'Ouvrir save' })
        await expect(openFetch).toHaveAttribute('data-click-navigate', '/plain')
        await expect(openSave).toHaveAttribute('data-click-navigate', '')
        const visited: string[] = []
        page.on('framenavigated', (frame) => {
          if (frame === page.mainFrame()) visited.push(frame.url())
        })
        await openSave.click()
        await openFetch.click()
        await expect(page).toHaveURL(/\/plain$/)
        expect(visited.some((url) => url.startsWith('about:'))).toBe(false)
      })
    }
  )
})
