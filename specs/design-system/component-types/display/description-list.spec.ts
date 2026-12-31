/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, freshOnFirstBoot } from '@/specs/fixtures'
import { expectTokenBound } from '@/specs/fixtures/token-contract'
import type { ServerFixtures } from '@/specs/fixtures'
import type { Locator, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * The pixels of edge an element draws above and below its content, read from
 * layout (`offsetHeight - clientHeight`) rather than from a computed style: a
 * row rule is exactly this, and an unruled row has none.
 */
const ruleUnder = (cell: Locator): Promise<number> =>
  cell.evaluate((el) => (el as HTMLElement).offsetHeight - el.clientHeight)

/**
 * E2E specs for the `description-list` component type
 *
 * User Story: US-DESIGN-SYSTEM-COMPONENT-TYPES-DISPLAY-DESCRIPTION-LIST
 *
 * Source: src/domain/models/app/pages/components/component-types/display/description-list.ts
 *
 * ─── THE ELEMENT IS THE FEATURE ─────────────────────────────────────────────
 *
 * Half of this type's reason to exist is that it emits a real `<dl>` with
 * `<dt>`/`<dd>` pairs, which is what makes a screen reader announce a term with
 * its detail. A two-column `grid` of `text` components looks identical and
 * announces six unrelated strings. So the first criterion asserts the TAGS, and
 * the layout criterion asserts that switching the reading direction does not
 * quietly trade them away — which is the one regression a purely visual check
 * would never catch.
 *
 * The empty-detail criterion is the other half: a row whose value is missing
 * has to keep its shape, or a summary panel silently loses a line and the
 * reader has no way to know a fact was absent rather than never declared.
 */

const buildApp = (components: readonly unknown[]) => ({
  name: 'kit-description-list-app',
  pages: [
    {
      name: 'Kit',
      path: '/kit',
      meta: { lang: 'en-US', title: 'Kit', description: 'The description-list component type' },
      components,
    },
  ],
})

const INVOICE = [
  { term: 'Client', detail: 'Ada Lovelace' },
  { term: 'Amount', detail: '4,120.00 €' },
  { term: 'Status', detail: 'Paid' },
]

/** The fixtures the shared criterion body below reads. */
type Fixtures = { readonly page: Page } & Pick<ServerFixtures, 'startServerWithSchema'>

/**
 * APP-DESIGN-SYSTEM-COMPONENT-DESCRIPTION-LIST-006, as one callable body: the @spec test below and
 * the regression both run it, so the two cannot drift apart.
 *
 * The `expect` PREFIX is load-bearing, not a naming preference. A factored criterion leaves no
 * literal `expect(` in the test body that calls it, and `check-progress`'s zero-assertion rule
 * reads the body statically — so a helper named otherwise would read as a test that asserts
 * nothing. The prefix is the same transitive-assertion convention the
 * `expect401Unauthorized`-style fixture helpers rely on.
 */
const expectRowActionInsideGrammar = async ({ page, startServerWithSchema }: Fixtures) => {
  // GIVEN: A row carrying an action, and one without
  await startServerWithSchema(
    buildApp([
      {
        type: 'description-list',
        items: [
          { term: 'Client', detail: 'Ada Lovelace', action: { label: 'Open', href: '/c/1042' } },
          { term: 'Status', detail: 'Paid' },
        ],
        props: { 'data-testid': 'facts' },
      },
    ])
  )

  // WHEN: The page is opened
  await page.goto('/kit')
  const facts = page.getByTestId('facts')

  // THEN: Every element inside a row is a term or a detail.
  //
  // A `dl` admits `div` wrappers, and a wrapper admits `dt` and `dd` and
  // nothing else — so the action link, rendered as their sibling, is
  // invalid markup rather than a styling choice. It matters beyond
  // pedantry: assistive technology pairs a `dl`'s terms with their details
  // by that structure, and a stray element inside the group is where that
  // pairing stops being predictable. `-004` already asserts the link works;
  // this asserts it is somewhere it is allowed to be
  const strays = await facts
    .locator('[data-description-row]')
    .evaluateAll((rows) =>
      rows.flatMap((row) =>
        [...row.children]
          .map((child) => child.tagName)
          .filter((tag) => tag !== 'DT' && tag !== 'DD')
      )
    )
  expect(strays, 'a row holds something that is neither a term nor a detail').toEqual([])

  // AND: The action is still an action — the cheapest way to satisfy the
  // line above is to drop the link, which would trade invalid markup for a
  // missing control
  await expect(facts.getByRole('link', { name: 'Open' })).toHaveAttribute('href', '/c/1042')
}

/**
 * APP-DESIGN-SYSTEM-COMPONENT-DESCRIPTION-LIST-007 — a customer summary of
 * three facts, one missing and one carrying an action, read on shadcn's part
 * names beside the `<dl>`/`<dt>`/`<dd>` elements and the `data-description-*`
 * names that stay: the terms in the muted foreground, a filled detail in the
 * foreground, the missing one a muted dash.
 */
const CUSTOMER_FACTS = [
  {
    term: 'Account manager',
    detail: 'Bruno Delacroix',
    action: { label: 'Reassign', href: '/customers/88/manager' },
  },
  { term: 'VAT number', detail: '' },
  { term: 'Payment terms', detail: '30 days end of month' },
]

const expectDescriptionListAnatomy = async ({ page, startServerWithSchema }: Fixtures) => {
  await startServerWithSchema(
    buildApp([
      { type: 'description-list', items: CUSTOMER_FACTS, props: { 'data-testid': 'customer' } },
    ])
  )
  await page.goto('/kit')
  const customer = page.getByTestId('customer')

  const list = customer.locator('dl')
  await expect(list).toHaveAttribute('data-slot', 'description-list')
  const rows = list.locator('div[data-slot="description-list-item"]')
  await expect(rows).toHaveCount(3)
  for (const row of await rows.all()) {
    await expect(row).toHaveAttribute('data-description-row', '')
  }
  await expect(list.locator('dt[data-slot="description-list-term"]')).toHaveCount(3)
  await expect(list.locator('dd[data-slot="description-list-detail"]')).toHaveCount(3)

  const term = list.locator('dt').first()
  await expectTokenBound(term, 'color', ['--color-muted-foreground', '--muted-foreground'], {
    message: 'a term reads in the muted foreground',
  })
  const filled = list.locator('dd').nth(2)
  await expect(filled).toHaveText('30 days end of month')
  await expectTokenBound(filled, 'color', ['--color-foreground', '--foreground'], {
    message: 'a filled detail reads in the foreground',
  })
  const empty = list.locator('dd').nth(1).locator('[data-description-empty]')
  await expect(empty).toHaveText('—')
  await expectTokenBound(empty, 'color', ['--color-muted-foreground', '--muted-foreground'], {
    message: 'a missing detail is a muted dash',
  })

  const action = list.getByRole('link', { name: 'Reassign' })
  await expect(action).toHaveAttribute('data-slot', 'description-list-action')
  await expect(action).toHaveAttribute('data-description-action', '')
  await expect(action).toHaveAttribute('href', '/customers/88/manager')
}

test.describe('US-DESIGN-SYSTEM-COMPONENT-TYPES-DISPLAY-DESCRIPTION-LIST: description-list', () => {
  test(
    'APP-DESIGN-SYSTEM-COMPONENT-DESCRIPTION-LIST-001: should emit a <dl> of <dt>/<dd> pairs in declaration order',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: Three facts about one invoice
      await startServerWithSchema(
        buildApp([{ type: 'description-list', items: INVOICE, props: { 'data-testid': 'facts' } }])
      )

      // WHEN: The page is opened
      await page.goto('/kit')
      const facts = page.getByTestId('facts')

      // THEN: The root is a real description list — not a grid that looks like one
      await expect(facts.locator('dl')).toHaveCount(1)

      // AND: One term and one detail per pair, in the order declared
      await expect(facts.locator('dt')).toHaveCount(3)
      await expect(facts.locator('dd')).toHaveCount(3)
      await expect(facts.locator('dt').nth(1)).toHaveText('Amount')
      await expect(facts.locator('dd').nth(1)).toHaveText('4,120.00 €')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-DESCRIPTION-LIST-002: should keep the <dl> markup when the layout stacks',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: The same facts in each layout
      await startServerWithSchema(
        buildApp([
          {
            type: 'description-list',
            items: INVOICE,
            layout: 'rows',
            props: { 'data-testid': 'rows' },
          },
          {
            type: 'description-list',
            items: INVOICE,
            layout: 'stacked',
            props: { 'data-testid': 'stacked' },
          },
        ])
      )

      // WHEN: The page is opened
      await page.goto('/kit')

      // THEN: Both are still description lists — the accessible pairing is what
      // must survive the switch, and it is the only thing here a stylesheet
      // could not have produced
      await expect(page.getByTestId('rows').locator('dl')).toHaveCount(1)
      await expect(page.getByTestId('stacked').locator('dl')).toHaveCount(1)

      // AND: They genuinely differ. Under `rows` the detail sits BESIDE its
      // term; under `stacked` it sits BELOW. Comparing the two geometries is
      // what tells a real layout switch from an inert key.
      const geometry = async (id: string) => {
        const term = await page.getByTestId(id).locator('dt').first().boundingBox()
        const detail = await page.getByTestId(id).locator('dd').first().boundingBox()
        if (term === null || detail === null) return undefined
        return { beside: detail.x > term.x + term.width - 1, below: detail.y > term.y }
      }
      expect(await geometry('rows')).toEqual({ beside: true, below: false })
      expect(await geometry('stacked')).toEqual({ beside: false, below: true })
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-DESCRIPTION-LIST-003: should keep a row whose detail is empty',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A panel where one fact is missing — the shape a record binding
      // produces for a null column
      await startServerWithSchema(
        buildApp([
          {
            type: 'description-list',
            items: [
              { term: 'Client', detail: 'Ada Lovelace' },
              { term: 'Reference', detail: '' },
              { term: 'Status', detail: 'Paid' },
            ],
            props: { 'data-testid': 'facts' },
          },
        ])
      )

      // WHEN: The page is opened
      await page.goto('/kit')
      const facts = page.getByTestId('facts')

      // THEN: All three rows are there. A collapsed row would tell the reader
      // the fact was never declared, when in truth it is declared and empty
      await expect(facts.locator('dt')).toHaveCount(3)
      await expect(facts.locator('dd')).toHaveCount(3)
      await expect(facts.locator('dt').nth(1)).toHaveText('Reference')

      // AND: The empty detail keeps a box of its own rather than a zero-height
      // seam, so the list still reads as a ladder
      const empty = await facts.locator('dd').nth(1).boundingBox()
      expect(empty === null ? 0 : empty.height).toBeGreaterThan(0)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-DESCRIPTION-LIST-004: should draw a row action as a link to its declared target',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: One row carrying an action and one without
      await startServerWithSchema(
        buildApp([
          {
            type: 'description-list',
            items: [
              {
                term: 'Client',
                detail: 'Ada Lovelace',
                action: { label: 'Open', href: '/c/1042' },
              },
              { term: 'Status', detail: 'Paid' },
            ],
            props: { 'data-testid': 'facts' },
          },
        ])
      )

      // WHEN: The page is opened
      await page.goto('/kit')
      const facts = page.getByTestId('facts')

      // THEN: Exactly one control, and it goes where it was told. An action
      // that renders as a button with no destination is the failure the
      // required `href` exists to make unavailable
      await expect(facts.getByRole('link', { name: 'Open' })).toHaveAttribute('href', '/c/1042')
      await expect(facts.getByRole('link')).toHaveCount(1)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-DESCRIPTION-LIST-005: should drop the row rules when dividers are turned off',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: The same list with the rules on (the default) and off
      await startServerWithSchema(
        buildApp([
          { type: 'description-list', items: INVOICE, props: { 'data-testid': 'ruled' } },
          {
            type: 'description-list',
            items: INVOICE,
            dividers: false,
            props: { 'data-testid': 'plain' },
          },
        ])
      )

      // WHEN: The page is opened
      await page.goto('/kit')
      const rule = (id: string) => ruleUnder(page.getByTestId(id).locator('dd').first())

      // THEN: The default draws a rule under the row …
      expect(await rule('ruled')).toBeGreaterThan(0)

      // … and turning dividers off removes it. Asserting both sides is what
      // makes this a test of the key rather than of the stylesheet
      expect(await rule('plain')).toBe(0)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-DESCRIPTION-LIST-006: should keep a row action inside the description list\u2019s own grammar',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A description list with one row carrying an action and one without
      // WHEN: The page is opened
      // THEN: Every child of a row is a term or a detail, and the action is still a working link
      //
      // The body lives in the helper above so the regression runs the same steps; the three lines
      // here are the summary the file's reader scans.
      await expectRowActionInsideGrammar({ page, startServerWithSchema })
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-DESCRIPTION-LIST-007: should name its list, rows, terms, details and row action with shadcn/ui part names, the terms muted and a missing detail a muted dash',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A customer summary of three facts, one missing and one carrying an action
      // WHEN: The page is opened
      // THEN: Each part carries its shadcn/ui name beside the dl/dt/dd it is,
      // the terms read muted, and the missing fact is a muted dash
      //
      // The body lives in the helper above so the rollup runs the same steps.
      await expectDescriptionListAnatomy({ page, startServerWithSchema })
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-DESCRIPTION-LIST-REGRESSION: an author summarises a record',
    { tag: ['@regression', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      test.setTimeout(60_000)

      await test.step('Setup: a summary panel with an action, an empty fact and a stacked twin', async () => {
        await startServerWithSchema(
          buildApp([
            {
              type: 'description-list',
              items: [
                {
                  term: 'Client',
                  detail: 'Ada Lovelace',
                  action: { label: 'Open', href: '/c/1042' },
                },
                { term: 'Reference', detail: '' },
                { term: 'Status', detail: 'Paid' },
              ],
              props: { 'data-testid': 'facts' },
            },
            {
              type: 'description-list',
              items: INVOICE,
              layout: 'stacked',
              dividers: false,
              props: { 'data-testid': 'stacked' },
            },
          ])
        )
        await page.goto('/kit')
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-DESCRIPTION-LIST-001: a real <dl> of pairs', async () => {
        const facts = page.getByTestId('facts')
        await expect(facts.locator('dl')).toHaveCount(1)
        await expect(facts.locator('dt')).toHaveCount(3)
        await expect(facts.locator('dd')).toHaveCount(3)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-DESCRIPTION-LIST-002: stacking keeps the <dl>', async () => {
        await expect(page.getByTestId('stacked').locator('dl')).toHaveCount(1)
        const term = await page.getByTestId('stacked').locator('dt').first().boundingBox()
        const detail = await page.getByTestId('stacked').locator('dd').first().boundingBox()
        expect(term !== null && detail !== null && detail.y > term.y).toBe(true)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-DESCRIPTION-LIST-003: the empty fact keeps its row', async () => {
        await expect(page.getByTestId('facts').locator('dt').nth(1)).toHaveText('Reference')
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-DESCRIPTION-LIST-004: the action is a link', async () => {
        await expect(page.getByTestId('facts').getByRole('link', { name: 'Open' })).toHaveAttribute(
          'href',
          '/c/1042'
        )
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-DESCRIPTION-LIST-005: dividers off removes the rule', async () => {
        expect(await ruleUnder(page.getByTestId('stacked').locator('dd').first())).toBe(0)
      })

      // ── Story: APP-DESIGN-SYSTEM-COMPONENT-DESCRIPTION-LIST-REGRESSION-2 ──
      {
        await test.step('APP-DESIGN-SYSTEM-COMPONENT-DESCRIPTION-LIST-REGRESSION-2: a row action is valid description-list markup — APP-DESIGN-SYSTEM-COMPONENT-DESCRIPTION-LIST-006: a row action stays inside the list’s own grammar', async () => {
          await expectRowActionInsideGrammar({
            page,
            startServerWithSchema: freshOnFirstBoot(startServerWithSchema),
          })
        })
      }

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-DESCRIPTION-LIST-007: each part carries its shadcn/ui name', async () => {
        await expectDescriptionListAnatomy({
          page,
          startServerWithSchema: freshOnFirstBoot(startServerWithSchema),
        })
      })
    }
  )
})
