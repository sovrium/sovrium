/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for the `field-specimen` page component
 *
 * User Story: US-PAGES-DESIGN-CONSOLE-FIELD-SPECIMEN
 *
 * Source: src/domain/models/app/pages/components/component-types/specialty/field-specimen.ts,
 *         src/presentation/render/resolve/field-specimen-resolver.ts,
 *         src/domain/models/app/tables/fields/field-types/catalog.ts
 *
 * ─── THE SPECIMEN THAT IS NOT ABOUT COMPONENTS ──────────────────────────────
 *
 * `specimen`, `swatch` and the design-boundary and stage `card` variants all
 * describe the COMPONENT half of the design system. This one describes the
 * other half: a table FIELD type, drawn as the control an author's record form
 * will actually show for it.
 *
 * It is a separate type rather than a second vocabulary on `specimen.subject`,
 * and the reason is that a field type has no component, no config literal to
 * print, no variant axis, no size axis and no state vocabulary. Folding it in
 * would put four permanently meaningless members on that node, make `type`
 * optional so a second XOR could exclude it, and need three decode rules to say
 * that half the struct is unreachable in one of its two modes.
 *
 * ─── WHY THE FIDELITY CLAIM IS THE POINT, AND `toBeVisible` IS NOT ──────────
 *
 * A field type has THREE drawing surfaces and
 * `src/presentation/design/field-type-behavior.ts` says in terms that they
 * *"legitimately differ"*. So a specimen cannot claim to show "the" rendering of
 * a field type; it shows ONE named surface's control, and the criterion that
 * keeps it honest is `-028`, which compares the drawn control against a REAL
 * crud-form on the same instance, per type.
 *
 * Every assertion below therefore reads an EMITTED ELEMENT or a resolved value,
 * never that something appeared. A specimen that rendered an empty `div` passes
 * `toBeVisible` and documents nothing — which is the exact failure this whole
 * component family exists to prevent elsewhere.
 *
 * ─── THE AUTHOR'S OWN PROPS SURVIVE ─────────────────────────────────────────
 *
 * The specimen is expanded into a `customHTML` component; a `data-testid`, an `id` or an
 * `aria-label` the author writes on it stays on the page (`-027`).
 */

/** The six `text` field types, each paired with the column carrying it below. */
const TEXT_FIELD_TYPES = [
  { type: 'single-line-text', column: 'single_line_text_field' },
  { type: 'long-text', column: 'long_text_field' },
  { type: 'email', column: 'email_field' },
  { type: 'url', column: 'url_field' },
  { type: 'phone-number', column: 'phone_number_field' },
  { type: 'rich-text', column: 'rich_text_field' },
] as const

/**
 * The emitted shape of a control, as both sides of the fidelity comparison
 * read it.
 *
 * Tag plus the discriminating attribute, because `input:text` and
 * `input:email` are the same tag and a comparison that ignored `type` would
 * report every text-shaped field as identical — which is precisely the
 * degenerate pass `-028`'s positive control exists to rule out.
 */
const controlSignature = (element: Element): string => {
  const tag = element.tagName.toLowerCase()
  const type = element.getAttribute('type')
  return type === null ? tag : `${tag}:${type}`
}

/**
 * An app with one table carrying the six text field types, a kit page, and —
 * on request — the ORACLE page.
 *
 * The oracle is a flag rather than a caller-supplied page, and that is worth a
 * line: it must be the same crud-form on every call site, over the same six
 * columns, or `-028` compares specimens against a form the author of the test
 * chose. A parameter invites two call sites to drift; a flag cannot.
 */
const buildApp = (components: readonly unknown[], withOracleForm = false) => ({
  name: 'field-specimen-app',
  tables: [
    {
      id: 1,
      name: 'contacts',
      fields: TEXT_FIELD_TYPES.map(({ type, column }, index) => ({
        id: index + 1,
        name: column,
        type,
      })),
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
  pages: [
    {
      name: 'Kit',
      path: '/kit',
      meta: { lang: 'en-US', title: 'Kit', description: 'Field specimens' },
      components,
    },
    ...(withOracleForm
      ? [
          {
            name: 'Form',
            path: '/form/:id',
            meta: { lang: 'en-US', title: 'Form', description: 'The oracle' },
            components: [
              {
                // The page form's edit path over an empty record: the same
                // crud-form island, since a page form creates nothing.
                type: 'form',
                dataSource: { table: 'contacts', mode: 'single', param: 'id' },
                fields: TEXT_FIELD_TYPES.map(({ column }) => ({ field: column })),
                action: { type: 'crud', operation: 'update', table: 'contacts' },
              },
            ],
          },
        ]
      : []),
  ],
})

test.describe('US-PAGES-DESIGN-CONSOLE-FIELD-SPECIMEN: drawing a field type in config', () => {
  test(
    'APP-PAGES-DESIGN-PRIMITIVES-027: should draw the control a field type gets, anchored on a name derived from the type',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A page declaring one field specimen and nothing else about it —
      // the minimum an author writes
      await startServerWithSchema(
        buildApp([
          {
            type: 'field-specimen',
            fieldType: 'long-text',
            props: { 'data-testid': 'specimen' },
          },
        ])
      )

      // WHEN: The page is opened
      await page.goto('/kit')

      // THEN: A real control is emitted — a `textarea` for `long-text`, which is
      // what the crud-form draws for it. Asserted as the EMITTED TAG rather
      // than as visibility, because an empty `div` is visible and documents
      // nothing.
      const specimen = page.getByTestId('specimen')
      const control = specimen.locator('[name]').first()
      await expect(control).toBeAttached()
      expect(await control.evaluate(controlSignature)).toBe('textarea')

      // AND — THE ANCHOR, DEFAULTED. `name` is what a comparison against a real
      // form is made on, and the default is the field type with hyphens
      // replaced by underscores because `FieldNameSchema` rejects a hyphen
      // outright. The two are NOT derivable from one another by a reader, and a
      // config page has no string operations with which to derive one — so the
      // default has to be deterministic or the two sides anchor on different
      // elements.
      await expect(control).toHaveAttribute('name', 'long_text')

      // AND: The wrapper carries NO control-like attribute of its own. The
      // anchor rule turns on `[name]` resolving to the control and not to the
      // frame around it; a wrapper carrying `name` would make every comparison
      // read the wrapper on both sides and agree vacuously.
      await expect(specimen).not.toHaveAttribute('name', /.*/)
    }
  )

  test(
    'APP-PAGES-DESIGN-PRIMITIVES-028: should draw each field type with the same control the real crud-form draws',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: An app carrying BOTH a real crud-form over the six text field
      // types and a page of specimens for the same six.
      //
      // THE FORM IS THE ORACLE, and it is the only honest one available: a
      // field type has no renderer of its own, three surfaces draw a control
      // for it, and they legitimately differ. This is what holds the specimen
      // to the surface it claims rather than letting it drift into a
      // hand-written second table.
      await startServerWithSchema(
        buildApp(
          TEXT_FIELD_TYPES.map(({ type }) => ({
            type: 'field-specimen',
            fieldType: type,
            props: { 'data-testid': `specimen-${type}` },
          })),
          true
        )
      )
      await executeQuery('INSERT INTO contacts DEFAULT VALUES')

      // WHEN: The control the REAL form draws for each type is read
      await page.goto('/form/1')
      await expect(page.getByRole('form', { name: /contacts/i })).toBeVisible()
      const formControls: Record<string, string> = {}
      for (const { type, column } of TEXT_FIELD_TYPES) {
        const control = page.locator(`[name="${column}"]`).first()
        await expect(control).toBeAttached()
        formControls[type] = await control.evaluate(controlSignature)
      }

      // THE POSITIVE CONTROL ON THE ORACLE. The six types must not all resolve
      // to one control — if they did, the comparison below would be satisfied
      // by a renderer that drew six identical text boxes and understood
      // nothing. Four distinct shapes is a floor that forbids the degenerate
      // case without pinning an exact count.
      expect(new Set(Object.values(formControls)).size).toBeGreaterThanOrEqual(4)

      // THEN: Each specimen draws the SAME control, per type.
      //
      // Anchored on `[name]` INSIDE the specimen on both sides, because
      // `rich-text`'s first descendant control is the deferred editor's
      // placeholder rather than the hidden mirror input that carries the name —
      // anchoring on the wrapper compares two different elements as if they
      // were one.
      await page.goto('/kit')
      for (const { type } of TEXT_FIELD_TYPES) {
        const control = page.getByTestId(`specimen-${type}`).locator('[name]').first()
        await expect(control, `${type} drew no named control`).toBeAttached()
        expect(await control.evaluate(controlSignature), `${type} must match the crud-form`).toBe(
          formControls[type]
        )
      }
    }
  )

  test(
    'APP-PAGES-DESIGN-PRIMITIVES-029: should host the control directly, with no form and no way to submit it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A page of specimens for types whose real controls write back —
      // `rich-text` is a contenteditable, and the whole set is what a crud-form
      // would POST.
      //
      // This is the CONDITION of drawing them at all, not a nicety. A specimen
      // is a preview frame, and ADR-022 A3 clause 2 says a preview frame may
      // carry no write path: a control hosted inside a live form on a read-only
      // console page would put a real write transport into the document
      // carrying the operator's session.
      await startServerWithSchema(
        buildApp(
          TEXT_FIELD_TYPES.map(({ type }) => ({
            type: 'field-specimen',
            fieldType: type,
            props: { 'data-testid': `specimen-${type}` },
          }))
        )
      )

      // WHEN: The page is opened
      await page.goto('/kit')

      // THEN: No form element exists on the page at all — the control is hosted
      // DIRECTLY, which is the difference between a specimen and a form
      await expect(page.locator('form')).toHaveCount(0)

      // AND: No control on it has a submission target by any route. Read as a
      // property rather than an attribute, because a `<button>` with no `type`
      // reports `type === 'submit'` — the HTML default — so an attribute check
      // passes on markup that submits.
      const wired = await page
        .locator('input, textarea, select, button, [contenteditable="true"]')
        .evaluateAll((elements) =>
          elements
            .filter((element) => {
              const control = element as HTMLInputElement | HTMLButtonElement
              return (
                element.closest('form') !== null ||
                control.form !== null ||
                element.hasAttribute('formaction') ||
                control.type?.toLowerCase() === 'submit'
              )
            })
            .map((element) => element.tagName.toLowerCase())
        )
      expect(wired, 'a field specimen carries a submission target').toEqual([])

      // AND — THE POSITIVE CONTROL, without which the three assertions above
      // are satisfied by a page that drew nothing at all. Six specimens, six
      // named controls.
      await expect(
        page.locator('[data-testid^="specimen-"] [name]'),
        'the page drew no controls, so the bounds above prove nothing'
      ).toHaveCount(TEXT_FIELD_TYPES.length)
    }
  )

  test(
    'APP-PAGES-DESIGN-PRIMITIVES-030: should report a DEFERRED control as deferred rather than claiming exactness',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: One field type whose control is fully server-rendered and one
      // that is code-split and loads on mount.
      //
      // A specimen is a static string that never mounts, so a deferred control
      // shows its PRE-MOUNT placeholder permanently. A page that presented that
      // as the rendering would be confidently wrong in the one place an
      // operator goes to stop guessing — so the fidelity is reported from the
      // produced markup rather than from a hand-maintained table.
      await startServerWithSchema(
        buildApp([
          {
            type: 'field-specimen',
            fieldType: 'long-text',
            props: { 'data-testid': 'exact' },
          },
          {
            type: 'field-specimen',
            fieldType: 'rich-text',
            props: { 'data-testid': 'deferred' },
          },
        ])
      )

      // WHEN: The page is opened
      await page.goto('/kit')

      // THEN: Each specimen states which of the two it is, and they DIFFER —
      // asserted as a pair, because a marker hard-wired to one value is
      // indistinguishable from no marker at all
      await expect(page.getByTestId('exact')).toHaveAttribute(
        'data-field-specimen-fidelity',
        'exact'
      )
      await expect(page.getByTestId('deferred')).toHaveAttribute(
        'data-field-specimen-fidelity',
        'deferred'
      )

      // AND: The caption naming the SURFACE this documents is present by
      // default. Omitting it would let the page assert that this is THE
      // rendering of the field type, which the existence of three differing
      // surfaces disproves.
      await expect(page.getByTestId('exact')).toContainText(/form/i)
    }
  )

  test(
    'APP-PAGES-DESIGN-PRIMITIVES-031: should suppress the per-control caption under `compact`, and never the fidelity marker',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: The same deferred type drawn twice — once standing alone, once
      // inside a group that states the surface ONCE above it.
      //
      // The caption is load-bearing where one control stands alone. In a form
      // drawing every field type at once, forty-nine copies of the same two
      // sentences would bury the form under one paragraph repeated — so it
      // moves from per-control to per-form, and `compact` is how a declaration
      // says which of the two shapes it is in.
      await startServerWithSchema(
        buildApp([
          {
            type: 'field-specimen',
            fieldType: 'rich-text',
            props: { 'data-testid': 'standalone' },
          },
          {
            type: 'field-specimen',
            fieldType: 'rich-text',
            compact: true,
            props: { 'data-testid': 'compact' },
          },
        ])
      )

      // WHEN: The page is opened
      await page.goto('/kit')

      // THEN: The standalone one carries its caption and the compact one does
      // not — asserted as a PAIR on the same page, so a renderer that dropped
      // the caption everywhere cannot pass by half
      await expect(page.getByTestId('standalone')).toContainText(/form/i)
      await expect(page.getByTestId('compact')).not.toContainText(/form/i)

      // AND — THE HONESTY THAT `compact` MUST NOT BUY. Suppressing the caption
      // is an editorial choice about repetition; suppressing the fidelity
      // marker would be a claim about the control. The marker survives.
      await expect(page.getByTestId('compact')).toHaveAttribute(
        'data-field-specimen-fidelity',
        'deferred'
      )

      // AND: The compact one still drew its control — without this, "no
      // caption" is satisfied by a specimen that rendered nothing
      await expect(page.getByTestId('compact').locator('[name]').first()).toBeAttached()
    }
  )
})

// ============================================================================
// REGRESSION TEST (@regression)
//
// Its own regression rather than a step inside the primitives one, on the
// precedent `-REGRESSION-2` set: that file's regression composes four
// COMPONENT-describing primitives on one page, and a page of field controls is
// a different page with a different fixture — it needs a table, and one of its
// criteria needs a second page carrying a real crud-form as the oracle.
//
// Numbered `-REGRESSION-5` because the family already holds `-REGRESSION`
// through `-REGRESSION-4` and one ID may name only one test.
//
// ─── THE ORACLE PAGE IS VISITED FIRST, AND THAT IS NOT COSMETIC ─────────────
//
// `-028` reads the real crud-form's controls and then compares the specimens
// against them. Reading the oracle first means the comparison has something to
// be wrong ABOUT: a run that visited the kit first and found the form empty
// would compare six specimens against six `undefined`s and pass.
// ============================================================================

test(
  'APP-PAGES-DESIGN-PRIMITIVES-REGRESSION-5: an author can show what each of their field types looks like, without shipping a form',
  { tag: ['@regression', '@domain:pages'] },
  async ({ page, startServerWithSchema, executeQuery }) => {
    await startServerWithSchema(
      buildApp(
        [
          ...TEXT_FIELD_TYPES.map(({ type }) => ({
            type: 'field-specimen',
            fieldType: type,
            props: { 'data-testid': `specimen-${type}` },
          })),
          {
            type: 'field-specimen',
            fieldType: 'rich-text',
            compact: true,
            props: { 'data-testid': 'compact' },
          },
        ],
        true
      )
    )

    const formControls: Record<string, string> = {}

    await test.step('Setup: read the control the REAL crud-form draws for each type', async () => {
      await executeQuery('INSERT INTO contacts DEFAULT VALUES')
      await page.goto('/form/1')
      await expect(page.getByRole('form', { name: /contacts/i })).toBeVisible()
      for (const { type, column } of TEXT_FIELD_TYPES) {
        const control = page.locator(`[name="${column}"]`).first()
        await expect(control).toBeAttached()
        formControls[type] = await control.evaluate(controlSignature)
      }
      // The positive control on the oracle: six types must not collapse to one
      // shape, or every comparison below is satisfied by six text boxes.
      expect(new Set(Object.values(formControls)).size).toBeGreaterThanOrEqual(4)
      await page.goto('/kit')
    })

    await test.step('APP-PAGES-DESIGN-PRIMITIVES-027: Draw the control, anchored on a derived name', async () => {
      const control = page.getByTestId('specimen-long-text').locator('[name]').first()
      await expect(control).toBeAttached()
      expect(await control.evaluate(controlSignature)).toBe('textarea')
      await expect(control).toHaveAttribute('name', 'long_text')
    })

    await test.step('APP-PAGES-DESIGN-PRIMITIVES-028: Match the real crud-form, per type', async () => {
      for (const { type } of TEXT_FIELD_TYPES) {
        const control = page.getByTestId(`specimen-${type}`).locator('[name]').first()
        await expect(control, `${type} drew no named control`).toBeAttached()
        expect(await control.evaluate(controlSignature), `${type} must match the form`).toBe(
          formControls[type]
        )
      }
    })

    await test.step('APP-PAGES-DESIGN-PRIMITIVES-029: Host the controls with no write path', async () => {
      await expect(page.locator('form')).toHaveCount(0)
      const wired = await page
        .locator('input, textarea, select, button, [contenteditable="true"]')
        .evaluateAll((elements) =>
          elements
            .filter((element) => {
              const control = element as HTMLInputElement | HTMLButtonElement
              return (
                element.closest('form') !== null ||
                control.form !== null ||
                element.hasAttribute('formaction') ||
                control.type?.toLowerCase() === 'submit'
              )
            })
            .map((element) => element.tagName.toLowerCase())
        )
      expect(wired, 'a field specimen carries a submission target').toEqual([])
      // Without this the bound above is satisfied by a page that drew nothing.
      await expect(page.locator('[data-testid^="specimen-"] [name]')).toHaveCount(
        TEXT_FIELD_TYPES.length
      )
    })

    await test.step('APP-PAGES-DESIGN-PRIMITIVES-030: Report a deferred control as deferred', async () => {
      await expect(page.getByTestId('specimen-long-text')).toHaveAttribute(
        'data-field-specimen-fidelity',
        'exact'
      )
      await expect(page.getByTestId('specimen-rich-text')).toHaveAttribute(
        'data-field-specimen-fidelity',
        'deferred'
      )
    })

    await test.step('APP-PAGES-DESIGN-PRIMITIVES-031: Suppress the caption under `compact`, never the marker', async () => {
      await expect(page.getByTestId('specimen-rich-text')).toContainText(/form/i)
      await expect(page.getByTestId('compact')).not.toContainText(/form/i)
      await expect(page.getByTestId('compact')).toHaveAttribute(
        'data-field-specimen-fidelity',
        'deferred'
      )
    })
  }
)
