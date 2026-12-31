/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for author class overrides, class-list validation and density
 *
 * User Story: US-DESIGN-CLASS-OVERRIDE
 * Source: src/presentation/design/resolve-classes.ts (the merge primitive)
 *         src/domain/models/app/tailwind-class-list.ts (what a class list may carry)
 *         src/domain/models/app/design/density.ts (the density ladder)
 *         src/domain/models/app/design/design-validation.ts (byZone resolves against the zone map)
 *
 * Three promises a Sovrium config keeps to its author:
 *
 *   1. **A declared `className` WINS.** The author's classes are merged over the recipe's,
 *      property by property: joined as plain strings, `p-8` beside a recipe's `px-3 py-1.5` would
 *      leave two live padding rules, and the ORDER TAILWIND EMITS THEM IN would decide the winner,
 *      not the author.
 *   2. **A class list may not fetch anything.** An arbitrary value carrying `url(` is refused at
 *      boot.
 *   3. **Density is the author's decision.** `design.density` is where it is declared.
 *
 * The first test carries a CONTROL button rendered from the same recipe with
 * no author `className`. Without it, `padding === '32px'` would pass just as
 * happily if the recipe had stopped applying altogether — which is a different
 * bug wearing this test's green.
 */

// ── Class-list refusals (APP-DESIGN-CLASS-OVERRIDE-004 and -005) ────────────

/** An app whose home page holds `components`, beside the keys of `extra`. */
const homeApp = (
  name: string,
  components: ReadonlyArray<Record<string, unknown>>,
  extra: Readonly<Record<string, unknown>> = {}
) => ({
  name,
  ...extra,
  pages: [
    {
      name: 'home',
      path: '/',
      meta: { lang: 'en-US', title: 'Home', description: 'Class lists' },
      components,
    },
  ],
})

/** The refusal of a class holding a character no class name uses. */
const characterRefusal = (found: string, token: string): string =>
  '`className` may not carry a backslash, a semicolon, a brace or a control character ' +
  `(found ${found} of \`${token}\`). No class name holds one: write the class without it instead.`

/** The refusal of a double quote that does not surround an attribute selector's value. */
const quoteRefusal = (position: number, token: string): string =>
  '`className` may hold a double quote only around an attribute selector\'s value, as in `[data-state="open"]`, ' +
  'holding letters, digits, `-`, `_`, `.`, `:` or `/`, in a class without a single quote ' +
  `(found a double quote at character ${position} of \`${token}\`). Write the value in single quotes instead.`

/** The refusal of an arbitrary value calling a function that loads or draws a resource. */
const functionRefusal = (needle: string, token: string): string =>
  `\`className\` may not carry \`${needle}\` inside an arbitrary value (found in \`${token}\`). ` +
  'Reference an asset through `design.imagery` or a `design.*` token and use the generated utility instead.'

/** A button whose props are `props`, for the refusal steps of the regression. */
const bookButton = (props: Record<string, unknown>) => [
  { type: 'button', props, children: ['Book'] },
]

/** A button carrying `className`, for the refusal steps of the regression. */
const classedBookButton = (className: string) => bookButton({ className })

/** The page of APP-DESIGN-CLASS-OVERRIDE-004. */
const characterApp = (components: ReadonlyArray<Record<string, unknown>>) =>
  homeApp('class-character-app', components)

const LEADS_TABLE = {
  id: 1,
  name: 'leads',
  fields: [{ id: 1, name: 'email', type: 'email', required: true }],
  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
} as const

/** A static price table whose first column carries `className`. */
const priceTable = (className: string) => ({
  type: 'table',
  caption: 'Our rates',
  tableHeaders: ['Service', 'Rate'],
  tableColumns: [{ className }, {}],
  tableRows: [
    ['Site visit', '90 euros'],
    ['Floor plan', '240 euros'],
  ],
})

/** The list of leads, its email entry carrying `className`. */
const leadList = (className: string) => ({
  type: 'list',
  dataSource: { table: 'leads' },
  listDisplay: {
    itemTemplate: { title: '$record.email', metadata: [{ field: 'email', className }] },
  },
})

/** The app of APP-DESIGN-CLASS-OVERRIDE-005, with the leads table and `forms` when given. */
const functionApp = (
  components: ReadonlyArray<Record<string, unknown>>,
  forms: ReadonlyArray<Record<string, unknown>> = []
) =>
  homeApp('class-function-app', components, {
    tables: [LEADS_TABLE],
    ...(forms.length === 0 ? {} : { forms }),
  })

test.describe('US-DESIGN-CLASS-OVERRIDE: Author class overrides, class-list validation and density', () => {
  test(
    'APP-DESIGN-CLASS-OVERRIDE-001: a declared className beats the recipe for the same property',
    { tag: ['@spec', '@domain:design'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: two buttons from the same recipe — one overriding its padding,
      // one left at the recipe default as the control
      await startServerWithSchema({
        name: 'class-override-app',
        pages: [
          {
            name: 'home',
            path: '/',
            meta: { lang: 'en-US', title: 'Home', description: 'Class override' },
            components: [
              { type: 'button', props: { className: 'p-8' }, children: ['Save'] },
              { type: 'button', children: ['Cancel'] },
            ],
          },
        ],
      })

      // WHEN: the page renders
      await page.goto('/')

      const overridden = await page
        .getByRole('button', { name: 'Save' })
        .evaluate((element) => globalThis.getComputedStyle(element).padding)
      const recipeDefault = await page
        .getByRole('button', { name: 'Cancel' })
        .evaluate((element) => globalThis.getComputedStyle(element).padding)

      // THEN: the author's `p-8` is what paints — 2rem on all four sides
      expect(overridden).toBe('32px')

      // AND the control proves the recipe was applying in the first place: it
      // painted a padding, and a DIFFERENT one. Both halves are load-bearing —
      // a recipe that stopped applying would also be "not 32px", at 0px.
      expect(recipeDefault).not.toBe('32px')
      expect(recipeDefault).not.toBe('0px')
    }
  )

  test(
    'APP-DESIGN-CLASS-OVERRIDE-002: a className carrying url() is refused at boot, naming the token',
    { tag: ['@spec', '@domain:design'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a config whose button styling declares an outbound asset fetch
      // WHEN: the server attempts to start
      // THEN: startup is REFUSED — the rejection IS the readback. The message
      // names the construct and quotes the offending token back, so the author
      // knows which class to fix rather than which file to search.
      await expect(
        startServerWithSchema({
          name: 'class-list-app',
          pages: [
            {
              name: 'home',
              path: '/',
              meta: { lang: 'en-US', title: 'Home', description: 'Class list' },
              components: [
                {
                  type: 'button',
                  props: { className: 'rounded bg-[url(https://tracker.example/pixel.png)]' },
                  children: ['Save'],
                },
              ],
            },
          ],
        })
      ).rejects.toThrow(/`url\(`[\s\S]*bg-\[url\(https:\/\/tracker\.example\/pixel\.png\)\]/)
    }
  )

  test(
    'APP-DESIGN-CLASS-OVERRIDE-003: a density ladder boots, and byZone must name a declared zone',
    { tag: ['@spec', '@domain:design'] },
    async ({ page, startServerWithSchema }) => {
      const steps = {
        compact: { rowY: '5px', controlH: '36px', buttonH: '28px', gap: '7px', text: '11px' },
        cozy: { rowY: '8px', controlH: '40px', buttonH: '32px', gap: '10px', text: '0.8125rem' },
        roomy: { rowY: '12px', controlH: '44px', buttonH: '36px', gap: '14px', text: '0.875rem' },
      }
      const zones = [
        { pattern: '/admin/*', zone: 'product' },
        { pattern: 'everything else', zone: 'marketing' },
      ]

      // GIVEN: a density ladder assigned to the two zones the app declares
      await startServerWithSchema({
        name: 'density-app',
        design: { density: { steps, byZone: { product: 'compact', marketing: 'roomy' } }, zones },
        pages: [
          {
            name: 'home',
            path: '/',
            meta: { lang: 'en-US', title: 'Home', description: 'Density' },
            components: [{ type: 'button', children: ['Save'] }],
          },
        ],
      })

      // WHEN: the page renders
      await page.goto('/')

      // THEN: the app boots and serves unaffected. This is the POSITIVE
      // CONTROL for the refusal below — without it, that refusal would pass
      // just as well if `design.density` were rejected wholesale.
      await expect(page.getByRole('button', { name: 'Save' })).toBeVisible()

      // WHEN: the same ladder assigns a density to a zone that is not declared
      // THEN: startup is refused, naming the unresolvable zone and listing the
      // zones that do exist. The alternative is silence: the assignment would
      // apply to nothing, every route would keep the step it had, and the
      // config would still read as if the product surface were compact.
      await expect(
        startServerWithSchema({
          name: 'density-app',
          design: { density: { steps, byZone: { produkt: 'compact' } }, zones },
          pages: [
            {
              name: 'home',
              path: '/',
              meta: { lang: 'en-US', title: 'Home', description: 'Density' },
              components: [{ type: 'button', children: ['Save'] }],
            },
          ],
        })
      ).rejects.toThrow(/assigns a density to zone 'produkt'[\s\S]*marketing, product/)
    }
  )

  test(
    "APP-DESIGN-CLASS-OVERRIDE-004: a class holding a backslash, a semicolon, a brace or a control character, or a double quote anywhere but around an attribute selector's value, is refused at boot, naming the character and its position, wherever the class list is written",
    { tag: ['@spec', '@domain:design'] },
    async ({ page, startServerWithSchema }) => {
      const refusalOf = (components: ReadonlyArray<Record<string, unknown>>) =>
        startServerWithSchema(characterApp(components)).then(
          () => 'started',
          (error: unknown) => String(error)
        )
      const sentence = characterRefusal

      // GIVEN (control): a heading set in a quoted typeface beside a button whose
      // background is an arbitrary colour; single quotes and brackets stay legal,
      // and so does a double-quoted attribute selector value, the shape released
      // documentation templates hold
      // WHEN: the server starts
      await startServerWithSchema(
        characterApp([
          {
            type: 'text',
            element: 'h1',
            props: { className: "font-['Georgia'] text-3xl" },
            content: 'Atelier',
          },
          {
            type: 'text',
            element: 'h2',
            props: { className: '[&[data-component-type="text"]]:italic' },
            content: 'Our rooms',
          },
          {
            type: 'button',
            props: { className: 'bg-[rgb(12,120,100)] p-8' },
            children: ['Book a visit'],
          },
        ])
      )

      // THEN: it serves the page, the arbitrary colour drawn
      await page.goto('/')
      const book = page.getByRole('button', { name: 'Book a visit' })
      await expect(book).toBeVisible()
      expect(await book.evaluate((element) => getComputedStyle(element).backgroundColor)).toBe(
        'rgb(12, 120, 100)'
      )
      // AND the quoted attribute selector matches: the subheading is drawn italic,
      // the heading beside it is not
      const rooms = page.getByRole('heading', { name: 'Our rooms' })
      expect(await rooms.evaluate((element) => getComputedStyle(element).fontStyle)).toBe('italic')
      expect(
        await page
          .getByRole('heading', { name: 'Atelier' })
          .evaluate((element) => getComputedStyle(element).fontStyle)
      ).toBe('normal')

      // GIVEN: a button whose arbitrary value spells a function name with a CSS
      // escape, pointing at a file the app itself serves
      // WHEN: the server starts
      // THEN: it is refused, naming the backslash and where it stands in the class
      const escaped = 'bg-[u\\72l(/brand/paper.avif)]'
      expect(
        await refusalOf([{ type: 'button', props: { className: escaped }, children: ['Book'] }])
      ).toContain(sentence('a backslash at character 6', escaped))

      // GIVEN: a double-quoted arbitrary value that is no attribute selector
      // THEN: it is refused, naming the first double quote and the single-quoted remedy
      const quoted = 'content-["open"]'
      expect(
        await refusalOf([{ type: 'button', props: { class: quoted }, children: ['Book'] }])
      ).toContain(quoteRefusal(10, quoted))

      // GIVEN: an attribute selector whose quoted value holds a bracket
      // THEN: it is refused at its opening quote
      const bracketed = '[&[data-note="a[b"]]:hidden'
      expect(
        await refusalOf([{ type: 'button', props: { className: bracketed }, children: ['Book'] }])
      ).toContain(quoteRefusal(14, bracketed))

      // GIVEN: an arbitrary property carrying a second declaration
      // THEN: it is refused, naming the semicolon
      const declarations = '[color:rgb(1,2,3);display:none]'
      expect(
        await refusalOf([
          { type: 'button', props: { className: declarations }, children: ['Book'] },
        ])
      ).toContain(sentence('a semicolon at character 18', declarations))

      // GIVEN: a class closing a rule block, written on a nested object of a
      // component's props, which the stylesheet compiler reads as well
      // THEN: it is refused, naming the closing brace
      const braced = '[color:red}]'
      expect(
        await refusalOf([
          { type: 'button', props: { menu: { className: braced } }, children: ['Book'] },
        ])
      ).toContain(sentence('a closing brace at character 11', braced))

      // GIVEN: a class carrying an invisible bell character
      // THEN: it is refused, the character written as its code point
      expect(
        await refusalOf([{ type: 'button', props: { className: 'p-4\u0007' }, children: ['Book'] }])
      ).toContain(sentence('the control character U+0007 at character 4', 'p-4U+0007'))
    }
  )

  test(
    'APP-DESIGN-CLASS-OVERRIDE-005: an arbitrary value calling a function that loads or draws another resource is refused at boot in any letter case, on a page node, a static table column, a list entry and a form part alike',
    { tag: ['@spec', '@domain:design'] },
    async ({ page, startServerWithSchema }) => {
      const refusalOf = (config: ReturnType<typeof functionApp>) =>
        startServerWithSchema(config).then(
          () => 'started',
          (error: unknown) => String(error)
        )
      const sentence = functionRefusal

      // GIVEN (control): the static table in a mono face and the list of leads
      // WHEN: the server starts
      await startServerWithSchema(functionApp([priceTable('font-mono'), leadList('font-medium')]))

      // THEN: the table is served
      await page.goto('/')
      await expect(page.getByRole('table', { name: 'Our rates' })).toBeVisible()

      // GIVEN: a page button drawing an image of the app's own file through `image(`
      // WHEN / THEN: the start is refused, naming the function
      const image = 'bg-[image(/brand/paper.avif)]'
      expect(
        await refusalOf(
          functionApp([{ type: 'button', props: { className: image }, children: ['Book'] }])
        )
      ).toContain(sentence('image(', image))

      // GIVEN: the same through `src(`, written in capitals
      // THEN: refused, the function named in lower case
      const source = 'bg-[SRC(/brand/paper.avif)]'
      expect(
        await refusalOf(
          functionApp([{ type: 'button', props: { className: source }, children: ['Book'] }])
        )
      ).toContain(sentence('src(', source))

      // GIVEN: a static table column's classes
      // THEN: refused as a page node's are
      const column = 'bg-[url(/brand/paper.avif)]'
      expect(await refusalOf(functionApp([priceTable(column)]))).toContain(sentence('url(', column))

      // GIVEN: a list entry's metadata classes drawing another element of the page
      // THEN: refused as a page node's are
      const element = 'bg-[element(#logo)]'
      expect(await refusalOf(functionApp([leadList(element)]))).toContain(
        sentence('element(', element)
      )

      // GIVEN: a form whose title blends two of the app's own images
      // THEN: refused, though each image is a path on this site
      const blend = 'bg-[cross-fade(url(/brand/a.avif),url(/brand/b.avif),50%)]'
      expect(
        await refusalOf(
          functionApp(
            [],
            [
              {
                id: 1,
                name: 'studio-intake',
                title: 'Start a project with us',
                submitTo: { table: 'leads' },
                fields: [{ kind: 'table-field', column: 'email', label: 'Email' }],
                classes: { parts: { title: blend } },
              },
            ]
          )
        )
      ).toContain(sentence('cross-fade(', blend))
    }
  )
})

// ============================================================================
// REGRESSION TEST (@regression) ONE OPTIMIZED test verifying the three
// promises hold together — covers: author class override, class-list refusal,
// density ladder + byZone resolution
//
// MULTI-SERVER by necessity, not by preference: most criteria assert that a
// config is REFUSED, so their schemas cannot be merged into the setup server —
// a config that refuses to boot has no page to render. The rendering
// assertions (the controls of 001, 003, 004 and 005) therefore run first,
// against one comprehensive app, and each refusal follows as its own start,
// refused at decode before anything is served.
// ============================================================================

test(
  'APP-DESIGN-CLASS-OVERRIDE-REGRESSION: an author overrides recipe classes, declares a density, and is refused for the class lists and zones that would otherwise fail silently',
  { tag: ['@regression', '@domain:design'] },
  async ({ page, startServerWithSchema }) => {
    const steps = {
      compact: { rowY: '5px', controlH: '36px', buttonH: '28px', gap: '7px', text: '11px' },
      cozy: { rowY: '8px', controlH: '40px', buttonH: '32px', gap: '10px', text: '0.8125rem' },
      roomy: { rowY: '12px', controlH: '44px', buttonH: '36px', gap: '14px', text: '0.875rem' },
    }
    const zones = [
      { pattern: '/admin/*', zone: 'product' },
      { pattern: 'everything else', zone: 'marketing' },
    ]

    const refusalOf = (config: Parameters<typeof startServerWithSchema>[0]) =>
      startServerWithSchema(config).then(
        () => 'started',
        (error: unknown) => String(error)
      )

    await test.step('Setup: an app declaring a density ladder, an overridden button and the legal class shapes', async () => {
      await startServerWithSchema({
        name: 'class-override-app',
        design: { density: { steps, byZone: { product: 'compact', marketing: 'roomy' } }, zones },
        tables: [LEADS_TABLE],
        pages: [
          {
            name: 'home',
            path: '/',
            meta: { lang: 'en-US', title: 'Home', description: 'Class override' },
            components: [
              { type: 'button', props: { className: 'p-8' }, children: ['Save'] },
              { type: 'button', children: ['Cancel'] },
              {
                type: 'text',
                element: 'h1',
                props: { className: "font-['Georgia'] text-3xl" },
                content: 'Atelier',
              },
              {
                type: 'text',
                element: 'h2',
                props: { className: '[&[data-component-type="text"]]:italic' },
                content: 'Our rooms',
              },
              {
                type: 'button',
                props: { className: 'bg-[rgb(12,120,100)] p-8' },
                children: ['Book a visit'],
              },
              priceTable('font-mono'),
              leadList('font-medium'),
            ],
          },
        ],
      })
      await page.goto('/')
    })

    await test.step('APP-DESIGN-CLASS-OVERRIDE-001: a declared className beats the recipe', async () => {
      const overridden = await page
        .getByRole('button', { name: 'Save' })
        .evaluate((element) => globalThis.getComputedStyle(element).padding)
      const recipeDefault = await page
        .getByRole('button', { name: 'Cancel' })
        .evaluate((element) => globalThis.getComputedStyle(element).padding)

      expect(overridden).toBe('32px')
      // The control: the recipe painted a padding, and a different one.
      expect(recipeDefault).not.toBe('32px')
      expect(recipeDefault).not.toBe('0px')
    })

    await test.step('APP-DESIGN-CLASS-OVERRIDE-003a: a density ladder boots and serves unaffected', async () => {
      await expect(page.getByRole('button', { name: 'Save' })).toBeVisible()
    })

    await test.step('APP-DESIGN-CLASS-OVERRIDE-004: single quotes, brackets and a quoted attribute value stay legal and take effect', async () => {
      const book = page.getByRole('button', { name: 'Book a visit' })
      await expect(book).toBeVisible()
      expect(await book.evaluate((element) => getComputedStyle(element).backgroundColor)).toBe(
        'rgb(12, 120, 100)'
      )
      const rooms = page.getByRole('heading', { name: 'Our rooms' })
      expect(await rooms.evaluate((element) => getComputedStyle(element).fontStyle)).toBe('italic')
      expect(
        await page
          .getByRole('heading', { name: 'Atelier' })
          .evaluate((element) => getComputedStyle(element).fontStyle)
      ).toBe('normal')
    })

    await test.step('APP-DESIGN-CLASS-OVERRIDE-005: a static table column and a list entry take legal classes', async () => {
      await expect(page.getByRole('table', { name: 'Our rates' })).toBeVisible()
    })

    await test.step('APP-DESIGN-CLASS-OVERRIDE-002: a className carrying url() is refused at boot', async () => {
      await expect(
        startServerWithSchema({
          name: 'class-list-app',
          pages: [
            {
              name: 'home',
              path: '/',
              meta: { lang: 'en-US', title: 'Home', description: 'Class list' },
              components: [
                {
                  type: 'button',
                  props: { className: 'rounded bg-[url(https://tracker.example/pixel.png)]' },
                  children: ['Save'],
                },
              ],
            },
          ],
        })
      ).rejects.toThrow(/`url\(`[\s\S]*bg-\[url\(https:\/\/tracker\.example\/pixel\.png\)\]/)
    })

    await test.step('APP-DESIGN-CLASS-OVERRIDE-004: a class holding a character no class name uses is refused, naming it and its position', async () => {
      const escaped = 'bg-[u\\72l(/brand/paper.avif)]'
      expect(await refusalOf(characterApp(bookButton({ className: escaped })))).toContain(
        characterRefusal('a backslash at character 6', escaped)
      )
      const quoted = 'content-["open"]'
      expect(await refusalOf(characterApp(bookButton({ class: quoted })))).toContain(
        quoteRefusal(10, quoted)
      )
      const bracketed = '[&[data-note="a[b"]]:hidden'
      expect(await refusalOf(characterApp(bookButton({ className: bracketed })))).toContain(
        quoteRefusal(14, bracketed)
      )
      const declarations = '[color:rgb(1,2,3);display:none]'
      expect(await refusalOf(characterApp(bookButton({ className: declarations })))).toContain(
        characterRefusal('a semicolon at character 18', declarations)
      )
      const braced = '[color:red}]'
      expect(await refusalOf(characterApp(bookButton({ menu: { className: braced } })))).toContain(
        characterRefusal('a closing brace at character 11', braced)
      )
      expect(await refusalOf(characterApp(bookButton({ className: 'p-4\u0007' })))).toContain(
        characterRefusal('the control character U+0007 at character 4', 'p-4U+0007')
      )
    })

    await test.step('APP-DESIGN-CLASS-OVERRIDE-005: a function that loads or draws a resource is refused in any letter case on every class list', async () => {
      const image = 'bg-[image(/brand/paper.avif)]'
      expect(await refusalOf(functionApp(classedBookButton(image)))).toContain(
        functionRefusal('image(', image)
      )
      const source = 'bg-[SRC(/brand/paper.avif)]'
      expect(await refusalOf(functionApp(classedBookButton(source)))).toContain(
        functionRefusal('src(', source)
      )
      const column = 'bg-[url(/brand/paper.avif)]'
      expect(await refusalOf(functionApp([priceTable(column)]))).toContain(
        functionRefusal('url(', column)
      )
      const element = 'bg-[element(#logo)]'
      expect(await refusalOf(functionApp([leadList(element)]))).toContain(
        functionRefusal('element(', element)
      )
      const blend = 'bg-[cross-fade(url(/brand/a.avif),url(/brand/b.avif),50%)]'
      expect(
        await refusalOf(
          functionApp(
            [],
            [
              {
                id: 1,
                name: 'studio-intake',
                title: 'Start a project with us',
                submitTo: { table: 'leads' },
                fields: [{ kind: 'table-field', column: 'email', label: 'Email' }],
                classes: { parts: { title: blend } },
              },
            ]
          )
        )
      ).toContain(functionRefusal('cross-fade(', blend))
    })

    await test.step('APP-DESIGN-CLASS-OVERRIDE-003b: byZone naming an undeclared zone is refused', async () => {
      await expect(
        startServerWithSchema({
          name: 'density-app',
          design: { density: { steps, byZone: { produkt: 'compact' } }, zones },
          pages: [
            {
              name: 'home',
              path: '/',
              meta: { lang: 'en-US', title: 'Home', description: 'Density' },
              components: [{ type: 'button', children: ['Save'] }],
            },
          ],
        })
      ).rejects.toThrow(/assigns a density to zone 'produkt'[\s\S]*marketing, product/)
    })
  }
)
