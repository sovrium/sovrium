/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { expectTokenBound, expectTokenNotBound } from '@/specs/fixtures/token-contract'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for the `preview` component type (DEC-129)
 *
 * User Story: US-DESIGN-SYSTEM-COMPONENT-TYPES-SPECIALTY-PREVIEW
 *
 * Source: src/domain/models/app/pages/components/component-types/specialty/preview.ts
 *
 * ─── EVERY CRITERION COMPARES TWO VALUES OF THE SAME OPTION ─────────────────
 *
 * "The option was applied" is not observable on one drawing: a renderer that
 * ignored `subject.value` entirely would draw the catalogue specimen, which
 * looks like a perfectly good preview. So each criterion draws the SAME type
 * and the SAME option at two different values and asserts they differ in the
 * way that option means. That is the only shape that can fail against a
 * renderer which resolves the type and drops the rest.
 *
 * ─── THE PART IS `data-design-preview-subject`, NOT THE CONSOLE'S WRAPPER ───
 *
 * `data-design-specimen="<type>"` looks like the obvious selector and is the
 * wrong one: it is an AUTHORED prop the admin console puts on a wrapper of its
 * own (`src/admin/config/pages/design-system/**`), not something the engine
 * emits. A `preview` on an ordinary app page would carry it only if that page's
 * author wrote it, so asserting it here would pass in the console and fail
 * everywhere else — and would make the type's contract depend on one consumer's
 * config.
 *
 * `preview` resolves the type itself, so it stamps its own: the drawn subject
 * carries `data-design-preview-subject="<resolved type>"`, which is also what
 * makes `-006` able to prove a `$param.type` resolved to a DIFFERENT type per
 * route rather than merely to something.
 *
 * ─── THE REFUSAL IS INHERITED AND MUST BE ASSERTED HERE ANYWAY ──────────────
 *
 * `-005` covers ADR-022 A3 clause 2: a preview is a preview frame, so it may
 * not draw a type carrying a write path. The rule lives in
 * `design-console-component-validation.ts` beside the identical one for
 * `specimen`, rather than in a second copy — which is exactly why it needs a
 * spec of its own here. A shared rule with coverage on only one of its two
 * callers goes quiet on the other without anything turning red.
 */

const buildApp = (components: readonly unknown[], path = '/kit') => ({
  name: 'kit-preview-app',
  design: { ramps: { brand: { '500': 'oklch(0.62 0.08 140)' } } },
  pages: [
    {
      id: 'kit',
      name: 'Kit',
      path,
      meta: { lang: 'en-US', title: 'Kit', description: 'The preview component type' },
      components,
    },
  ],
})

/**
 * The destructive badge's INK binds the destructive role. Its ground is
 * shadcn/ui's pale tint — a `color-mix` of `--destructive` at 10 %, which no
 * token resolves to on its own — so the ground is not a read a token can make,
 * and the text colour is: `text-destructive` on the destructive value, the
 * foreground on `outline`.
 */
const DESTRUCTIVE_INK = ['--color-destructive'] as const

/** The drawn specimen's first element inside the preview carrying `testId`. */
const specimenOf = (page: Page, testId: string) =>
  page.getByTestId(testId).locator('[data-design-preview-subject] *').first()

/**
 * The two badge previews paint differently in the way `badgeVariant` means:
 * the destructive one inks its text in the destructive role, the outline one
 * does not. A renderer that resolved the type and dropped `subject.value` draws
 * the catalogue specimen twice — the same ink on both — so one of the two
 * reads fails.
 */
async function expectVariantsPaintDifferently(page: Page): Promise<void> {
  await expectTokenBound(specimenOf(page, 'destructive'), 'color', DESTRUCTIVE_INK)
  await expectTokenNotBound(specimenOf(page, 'outline'), 'color', DESTRUCTIVE_INK)
}

test.describe('US-DESIGN-SYSTEM-COMPONENT-TYPES-SPECIALTY-PREVIEW: preview', () => {
  test(
    'APP-DESIGN-SYSTEM-COMPONENT-PREVIEW-001: should draw the named type with the named option set to the named value',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: One option of one type, at two of its values.
      //
      // `badgeVariant` and NOT `variant`: badge carries both, and `variant` is
      // the BODY discriminator (`status` / `contrast`) while `badgeVariant` is
      // the visual one. A preview over `variant: outline` paints the default badge twice, so the
      // assertion below would compare a value with itself.
      await startServerWithSchema(
        buildApp([
          {
            type: 'preview',
            subject: { type: 'badge', option: 'badgeVariant', value: 'outline' },
            props: { 'data-testid': 'outline' },
          },
          {
            type: 'preview',
            subject: { type: 'badge', option: 'badgeVariant', value: 'destructive' },
            props: { 'data-testid': 'destructive' },
          },
        ])
      )

      // WHEN: The page is opened
      await page.goto('/kit')

      // THEN: Each preview really drew a badge …
      await expect(
        page.getByTestId('outline').locator('[data-design-preview-subject]')
      ).toHaveCount(1)
      await expect(
        page.getByTestId('destructive').locator('[data-design-preview-subject]')
      ).toHaveCount(1)

      // … and the two differ in the way `variant` means. A renderer that drew
      // the catalogue specimen and ignored `value` would paint them identically,
      // and would pass every assertion above this one
      await expectVariantsPaintDifferently(page)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-PREVIEW-002: should apply a boolean and a numeric option value',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A boolean option at both values, and a numeric one that changes
      // how many members of a group are drawn
      await startServerWithSchema(
        buildApp([
          {
            type: 'preview',
            subject: { type: 'swatch', option: 'showHex', value: true },
            props: { 'data-testid': 'hex' },
          },
          {
            type: 'preview',
            subject: { type: 'swatch', option: 'showHex', value: false },
            props: { 'data-testid': 'no-hex' },
          },
          {
            type: 'preview',
            subject: { type: 'avatar', option: 'max', value: 2 },
            props: { 'data-testid': 'capped' },
          },
        ])
      )

      // WHEN: The page is opened
      await page.goto('/kit')

      // THEN: The boolean bites in both directions — a hex value appears under
      // `true` and not under `false`, so neither reading is the default
      await expect(page.getByTestId('hex')).toContainText(/#[0-9a-f]{6}/i)
      await expect(page.getByTestId('no-hex')).not.toContainText(/#[0-9a-f]{6}/i)

      // AND: The number bites too. The catalogue's avatar specimen is a group of
      // three, so a cap of two must draw two faces and an overflow of one
      await expect(page.getByTestId('capped').locator('[data-avatar-item]')).toHaveCount(2)
      await expect(page.getByTestId('capped').locator('[data-avatar-overflow]')).toHaveText('+1')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-PREVIEW-003: should print the option and its value unless told not to',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: The same preview with the readout left alone and turned off
      await startServerWithSchema(
        buildApp([
          {
            type: 'preview',
            subject: { type: 'badge', option: 'badgeVariant', value: 'outline' },
            props: { 'data-testid': 'labelled' },
          },
          {
            type: 'preview',
            subject: { type: 'badge', option: 'badgeVariant', value: 'outline' },
            showValue: false,
            props: { 'data-testid': 'bare' },
          },
        ])
      )

      // WHEN: The page is opened
      await page.goto('/kit')

      // THEN: The default names what is being shown — a picture with no caption
      // in a table of forty options is a picture of nothing in particular
      const readout = page.getByTestId('labelled').locator('[data-design-preview-value]')
      await expect(readout).toContainText('badgeVariant')
      await expect(readout).toContainText('outline')

      // AND: Turning it off removes it, for the Configuration row whose own left
      // column already carries the path
      await expect(page.getByTestId('bare').locator('[data-design-preview-value]')).toHaveCount(0)
      await expect(page.getByTestId('bare').locator('[data-design-preview-subject]')).toHaveCount(1)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-PREVIEW-004: should draw an authored caption under the drawing',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A preview whose caption says what the VALUE does, which is the
      // thing a schema description cannot say
      await startServerWithSchema(
        buildApp([
          {
            type: 'preview',
            subject: { type: 'badge', option: 'badgeVariant', value: 'outline' },
            caption: 'A quieter badge, for a status the reader is not being asked to act on.',
            props: { 'data-testid': 'captioned' },
          },
          {
            type: 'preview',
            subject: { type: 'badge', option: 'badgeVariant', value: 'outline' },
            props: { 'data-testid': 'plain' },
          },
        ])
      )

      // WHEN: The page is opened
      await page.goto('/kit')

      // THEN: The authored sentence is drawn …
      await expect(
        page.getByTestId('captioned').locator('[data-design-preview-caption]')
      ).toHaveText('A quieter badge, for a status the reader is not being asked to act on.')

      // … and no caption element is invented for a preview that declared none.
      // An empty caption box is a row that reads as unfinished
      await expect(page.getByTestId('plain').locator('[data-design-preview-caption]')).toHaveCount(
        0
      )
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-PREVIEW-005: should refuse at boot a subject that carries a write path',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: A preview naming a type whose renderer emits a live submit control

      // WHEN: The app is asked to boot on it
      const boot = startServerWithSchema(
        buildApp([
          {
            type: 'preview',
            subject: { type: 'form', option: 'submitLabel', value: 'Save' },
          },
        ])
      )

      // THEN: The app refuses to boot, naming the type. A preview is a preview
      // frame, and ADR-022 A3 clause 2 says a preview frame may carry no write
      // path — the same rule `specimen` already meets, asserted here because a
      // shared rule covered on one caller goes quiet on the other
      await expect(boot).rejects.toThrow(/form/)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-PREVIEW-007: should refuse at boot an option path the subject type does not publish',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: A preview whose subject names a catalogued type, and an option
      // path that type publishes no option under. `type` is the discriminator
      // of every component and an option of none, though it LOOKS like a property of the badge.
      //
      // `form` is a type the write-path refusal (-005) keeps out of a preview frame, whichever key
      // names it.

      // WHEN: The app is asked to boot on it
      const boot = startServerWithSchema(
        buildApp([
          {
            type: 'preview',
            subject: { type: 'badge', option: 'type', value: 'form' },
          },
        ])
      )

      // THEN: The app refuses to boot, naming the option path and the type it
      // is not an option of. Refused at BOOT and not at render, for the same
      // reason a filter-bar condition over a field the bar does not offer is:
      // a config fact the catalogue can answer is answered before a page is
      // served, and a page that silently draws the wrong thing is worse than
      // one that does not start. The literal `type` and `badge` are asserted
      // together so a message that names only one of them fails.
      await expect(boot).rejects.toThrow(/type[\s\S]*badge|badge[\s\S]*type/)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-PREVIEW-008: should refuse at boot a value outside a closed option’s own set',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: A preview naming an option the subject really has, at a value
      // that option does not accept. `badge.variant` publishes exactly
      // `['status', 'contrast']`, and `outline` belongs to the OTHER axis on
      // the same type — `badgeVariant`, which paints it.
      //
      // `-007` refuses a path that does not exist; this one refuses a path that exists with a value
      // that does not belong to it. Accepted, it would change nothing on screen and leave the card
      // announcing a value beside a picture of the default.
      //
      // SCOPED TO CLOSED OPTIONS, DELIBERATELY. `schemaOptionTree` publishes a `kind` per row and a
      // `values` list only where that kind is `enum`, so membership is decidable there and
      // meaningless everywhere else: an option declared `string` has no set to be outside of.

      // WHEN: The app is asked to boot on it
      const boot = startServerWithSchema(
        buildApp([
          {
            type: 'preview',
            subject: { type: 'badge', option: 'variant', value: 'outline' },
          },
        ])
      )

      // THEN: The app refuses, naming the value it rejected and at least one
      // value it would have accepted. Naming an accepted value is the part
      // that makes the message worth reading: the mistake it answers is an
      // author reaching for a plausible word on the wrong axis, and a message
      // that lists `status` and `contrast` tells them so immediately
      await expect(boot).rejects.toThrow(/outline/)
      await expect(boot).rejects.toThrow(/status|contrast/)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-PREVIEW-009: should draw nothing when a routed option aims at the key the renderer dispatches on',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A routed preview taking its option and value from the path as well as its type — the
      // same deferral `-006` establishes, one axis further. A `$param.` path is a placeholder at
      // boot, so it is checked when the request names it.
      await startServerWithSchema(
        buildApp(
          [
            {
              type: 'preview',
              subject: { type: '$param.type', option: '$param.option', value: '$param.value' },
              props: { 'data-testid': 'routed' },
            },
          ],
          '/kit/:type/:option/:value'
        )
      )

      // WHEN: The route is asked for `type`, which is what the component renderer dispatches on,
      // set to a component a preview may not draw
      await page.goto('/kit/badge/type/form')

      // THEN: No form, and no control that could submit one: the frame's contract is that it
      // carries no write path, whichever way the type is named.
      const frame = page.getByTestId('routed')
      await expect(frame.locator('form')).toHaveCount(0)
      await expect(frame.locator('button[type="submit"]')).toHaveCount(0)

      // AND: The same holds one level down, for a child of a container.
      await page.goto('/kit/card/children%5B%5D.type/form')
      await expect(frame.locator('form')).toHaveCount(0)
      await expect(frame.locator('button[type="submit"]')).toHaveCount(0)

      // AND: An option that merely SHARES the word still draws. A column's data
      // kind names a field type, not a component, and a Configuration section
      // exists to illustrate exactly that
      await page.goto('/kit/table/columns%5B%5D.type/number')
      await expect(frame.locator('[data-design-preview-subject]')).toHaveAttribute(
        'data-design-preview-subject',
        'table'
      )
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-PREVIEW-006: should resolve a subject deferred to the route',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: ONE declaration whose subject type comes from the path — the
      // shape a per-type Configuration page is built from
      await startServerWithSchema(
        buildApp(
          [
            {
              type: 'preview',
              subject: { type: '$param.type', option: 'badgeVariant', value: 'outline' },
              props: { 'data-testid': 'routed' },
            },
          ],
          '/kit/:type'
        )
      )

      // WHEN: The page is opened for one type …
      await page.goto('/kit/badge')

      // THEN: … it draws that type
      await expect(
        page.getByTestId('routed').locator('[data-design-preview-subject]')
      ).toHaveAttribute('data-design-preview-subject', 'badge')

      // WHEN: The same declaration is opened for another
      await page.goto('/kit/alert')

      // THEN: It draws the other. One declaration, ninety pages — the trade
      // `specimen.subject.type` already makes, one axis over
      await expect(
        page.getByTestId('routed').locator('[data-design-preview-subject]')
      ).toHaveAttribute('data-design-preview-subject', 'alert')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-PREVIEW-REGRESSION: a Configuration section draws one option at several values',
    { tag: ['@regression', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      test.setTimeout(60_000)

      await test.step('Setup: one option at two values, one captioned, plus a routed row template', async () => {
        await startServerWithSchema({
          name: 'kit-preview-app',
          design: { ramps: { brand: { '500': 'oklch(0.62 0.08 140)' } } },
          pages: [
            {
              id: 'kit',
              name: 'Kit',
              path: '/kit',
              meta: { lang: 'en-US', title: 'Kit', description: 'The preview component type' },
              components: [
                {
                  type: 'preview',
                  subject: { type: 'badge', option: 'badgeVariant', value: 'outline' },
                  caption: 'A quieter badge.',
                  props: { 'data-testid': 'outline' },
                },
                {
                  type: 'preview',
                  subject: { type: 'badge', option: 'badgeVariant', value: 'destructive' },
                  showValue: false,
                  props: { 'data-testid': 'destructive' },
                },
                {
                  type: 'preview',
                  subject: { type: 'swatch', option: 'showHex', value: true },
                  props: { 'data-testid': 'hex' },
                },
              ],
            },
            {
              id: 'routed',
              name: 'Routed',
              path: '/kit/:type',
              meta: { lang: 'en-US', title: 'Routed', description: 'One declaration, many types' },
              components: [
                {
                  type: 'preview',
                  subject: { type: '$param.type', option: 'badgeVariant', value: 'outline' },
                  props: { 'data-testid': 'routed' },
                },
              ],
            },
          ],
        })
        await page.goto('/kit')
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-PREVIEW-001: the two values paint differently', async () => {
        await expectVariantsPaintDifferently(page)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-PREVIEW-002: a boolean value bites', async () => {
        await expect(page.getByTestId('hex')).toContainText(/#[0-9a-f]{6}/i)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-PREVIEW-003: the readout is on by default, off on request', async () => {
        await expect(
          page.getByTestId('outline').locator('[data-design-preview-value]')
        ).toContainText('outline')
        await expect(
          page.getByTestId('destructive').locator('[data-design-preview-value]')
        ).toHaveCount(0)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-PREVIEW-004: the authored caption is drawn', async () => {
        await expect(
          page.getByTestId('outline').locator('[data-design-preview-caption]')
        ).toHaveText('A quieter badge.')
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-PREVIEW-006: one declaration draws the type the route names', async () => {
        await page.goto('/kit/badge')
        await expect(
          page.getByTestId('routed').locator('[data-design-preview-subject]')
        ).toHaveAttribute('data-design-preview-subject', 'badge')
        await page.goto('/kit/alert')
        await expect(
          page.getByTestId('routed').locator('[data-design-preview-subject]')
        ).toHaveAttribute('data-design-preview-subject', 'alert')
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-PREVIEW-005: a write-path subject is refused at boot', async () => {
        // Its own boot, because the refusal is the app failing to start — there
        // is no page to open. The precedent is every other refusal spec that
        // rides a regression (`specs/design/design-components.spec.ts`).
        await expect(
          startServerWithSchema(
            buildApp([
              { type: 'preview', subject: { type: 'form', option: 'submitLabel', value: 'Save' } },
            ])
          )
        ).rejects.toThrow(/form/)
      })

      // ── Story: APP-DESIGN-SYSTEM-COMPONENT-PREVIEW-REGRESSION-2 ──
      {
        await test.step('APP-DESIGN-SYSTEM-COMPONENT-PREVIEW-REGRESSION-2: an option path that would replace the drawing is refused, at boot and off the route — APP-DESIGN-SYSTEM-COMPONENT-PREVIEW-007: an option path the type does not publish is refused at boot', async () => {
          await expect(
            startServerWithSchema(
              buildApp([
                { type: 'preview', subject: { type: 'badge', option: 'type', value: 'form' } },
              ]),
              { freshDatabase: true }
            )
          ).rejects.toThrow(/type[\s\S]*badge|badge[\s\S]*type/)
        })

        await test.step('APP-DESIGN-SYSTEM-COMPONENT-PREVIEW-009: the same path off the route draws nothing', async () => {
          // Its own boot, because the step above asserts a boot that FAILS. The two halves are one
          // criterion: a literal path is refused before the page is served, and a path from the URL
          // is refused at the request.
          await startServerWithSchema(
            buildApp(
              [
                {
                  type: 'preview',
                  subject: { type: '$param.type', option: '$param.option', value: '$param.value' },
                  props: { 'data-testid': 'routed' },
                },
              ],
              '/kit/:type/:option/:value'
            )
          )
          await page.goto('/kit/badge/type/form')
          const frame = page.getByTestId('routed')
          await expect(frame.locator('form')).toHaveCount(0)
          await expect(frame.locator('button[type="submit"]')).toHaveCount(0)
        })
      }

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-PREVIEW-008: a value outside a closed option set is refused at boot', async () => {
        const boot = startServerWithSchema(
          buildApp([
            { type: 'preview', subject: { type: 'badge', option: 'variant', value: 'outline' } },
          ])
        )
        await expect(boot).rejects.toThrow(/outline/)
      })
    }
  )
})
