/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  test,
  expect,
  emptyAppTables,
  createTempConfigFile,
  cleanupTempConfigFile,
} from '@/specs/fixtures'
import { captureCliCommand } from '@/specs/fixtures/cli'
import { waitForIslandReady } from '@/specs/fixtures/island'
import type { Locator, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for the parts a component draws INSIDE itself and that its
 * `classes` reach by name: a hosted form's title, description, field grid,
 * labels, controls, button and errors (and the same names on a page form), a
 * code block's frame and file bar, a written table's header, rows and cells,
 * a language switcher's link, a rich-text field's prose, a list's shell, a
 * gallery's grid and card pieces, and a calendar's events, days and toolbar.
 *
 * Source story: docs/user-stories/as-developer/design/component-classes-content-parts.md
 *   → US-DESIGN-COMPONENT-CLASSES-CONTENT-PARTS
 *
 * Every assertion compares a COMPUTED style with a reference element carrying
 * the same utility as a plain class, as the first half of the family does in
 * `component-classes.spec.ts`: a class that reaches the element but not the
 * stylesheet paints nothing, and only a computed value catches that.
 */

const computed = (locator: Locator, property: string): Promise<string> =>
  locator.evaluate((element, name) => getComputedStyle(element).getPropertyValue(name), property)

const reference = (testId: string, className: string) => ({
  type: 'text' as const,
  element: 'span' as const,
  content: testId,
  props: { 'data-testid': testId, className },
})

const refValue = (page: Page, testId: string, property: string): Promise<string> =>
  computed(page.getByTestId(testId), property)

const homePage = (components: readonly unknown[]) => ({
  name: 'home',
  path: '/',
  meta: { lang: 'en-US', title: 'Parts', description: 'Component classes by part' },
  components,
})

/** One page of the client book (`-028`). */
const clientPage = (name: string, path: string, components: readonly unknown[]) => ({
  name,
  path,
  meta: { lang: 'en-US', title: name, description: `The ${name} page` },
  components,
})

/**
 * The client desk (`-030`, `-031`): an app whose design styles every part of a
 * form, the client form placed by reference, an edit page bound to one client,
 * and the client list's record sheet. A client's account code may not be `TBD`,
 * so a save can be refused beside the field it names.
 */
const clientDeskApp = () => ({
  name: 'client-desk',
  design: {
    components: {
      form: {
        parts: {
          body: 'grid gap-y-[22px]',
          label: 'uppercase tracking-wider',
          submit: 'rounded-none',
          error: 'text-[13px]',
          summary: 'border-4 border-solid',
        },
      },
    },
  },
  tables: [
    {
      id: 1,
      name: 'clients',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const },
        { id: 2, name: 'code', type: 'single-line-text' as const },
      ],
      permissions: { read: 'all' as const, create: 'all' as const, update: 'all' as const },
      rules: [
        {
          name: 'real-account-code',
          kind: 'validate' as const,
          require: { field: 'code', operator: 'neq' as const, value: 'TBD' },
          message: 'Give the client a real account code.',
        },
      ],
    },
  ],
  forms: [
    {
      id: 1,
      name: 'new-client',
      title: 'New client',
      path: '/new-client',
      submitTo: { table: 'clients' },
      onError: { type: 'message' as const, message: 'Not saved. Check the fields.' },
      fields: [
        { kind: 'table-field' as const, column: 'name', label: 'Name', required: true },
        { kind: 'table-field' as const, column: 'code', label: 'Code' },
      ],
    },
  ],
  pages: [
    clientPage('formref', '/', [{ type: 'form' as const, formRef: 'new-client' }]),
    clientPage('edit', '/clients/:id', [
      {
        type: 'form' as const,
        dataSource: { table: 'clients', mode: 'single' as const, param: 'id' },
        action: { type: 'crud' as const, operation: 'update' as const, table: 'clients' },
        fields: [{ field: 'name' }, { field: 'code' }],
      },
    ]),
    clientPage('book', '/book', [
      {
        type: 'sheet' as const,
        id: 'client-sheet',
        dataSource: { table: 'clients' },
        title: 'Client',
      },
    ]),
  ],
})

/**
 * The row gaps of `from` and of each element above it, up to and including
 * `until` (a CSS selector): the element holding a form's fields is one of them.
 */
const rowGapsAbove = (from: Locator, until: string): Promise<readonly string[]> =>
  from.evaluate((element, stop) => {
    const gaps: string[] = []
    for (let node: Element | null = element; node !== null; node = node.parentElement) {
      gaps.push(globalThis.getComputedStyle(node).rowGap)
      if (node.matches(stop)) break
    }
    return gaps
  }, until)

/** The island props a served page hands its scripts, decoded from their attributes. */
const islandPropsOf = (html: string): readonly string[] =>
  [...html.matchAll(/data-island-props="([^"]*)"/g)].map((match) =>
    (match[1] ?? '')
      .replaceAll('&quot;', '"')
      .replaceAll('&#x27;', "'")
      .replaceAll('&#39;', "'")
      .replaceAll('&lt;', '<')
      .replaceAll('&gt;', '>')
      .replaceAll('&amp;', '&')
  )

/** How many times `needle` is written in `haystack`. */
const occurrences = (haystack: string, needle: string): number => haystack.split(needle).length - 1

/**
 * The box a control is drawn in: the control itself when it draws a
 * border, else the nearest element around it that does (a record
 * picker's input sits inside the box that draws it).
 */
const boxOf = (control: Locator): Promise<{ readonly border: string; readonly text: string }> =>
  control.evaluate((element) => {
    const drawn = (node: Element | null): Element | null =>
      node === null || globalThis.getComputedStyle(node).borderTopWidth !== '0px'
        ? node
        : drawn(node.parentElement)
    const box = drawn(element) ?? element
    return {
      border: globalThis.getComputedStyle(box).borderTopWidth,
      text: globalThis.getComputedStyle(element).fontSize,
    }
  })

/** An app directory whose list draws each row from its own children: a bordered card per app (`-019`). */
const appsDirectory = (classes?: Readonly<Record<string, unknown>>) => ({
  name: 'classes-list-children',
  tables: [
    {
      name: 'apps',
      fields: [{ name: 'name', type: 'single-line-text' as const }],
      permissions: { read: 'all' as const },
    },
  ],
  pages: [
    homePage([
      {
        type: 'list' as const,
        props: { id: 'apps-list', 'aria-label': 'Apps' },
        dataSource: { table: 'apps' },
        ...(classes === undefined ? {} : { classes }),
        children: [
          {
            type: 'container' as const,
            props: { className: 'rounded-md border p-4' },
            children: [{ type: 'text' as const, content: '$record.name' }],
          },
        ],
      },
      reference('ref-flex-column', 'flex flex-col gap-2'),
    ]),
  ],
})

/** The announcement form an intranet manager publishes from — a hosted form with a title and a description. */
const announcementApp = (form: Readonly<Record<string, unknown>>, extra: readonly unknown[] = []) =>
  ({
    name: 'classes-hosted-form-header',
    tables: [
      {
        id: 1,
        name: 'announcements',
        fields: [
          { id: 1, name: 'headline', type: 'single-line-text' as const, required: true },
          { id: 2, name: 'body', type: 'long-text' as const },
        ],
        permissions: { read: 'all', comment: 'all', create: 'all', update: 'all', delete: 'all' },
      },
    ],
    forms: [
      {
        id: 1,
        name: 'publish-announcement',
        title: 'Publish an announcement',
        description: 'It reaches every member on their home page.',
        access: { require: 'all' as const },
        submitTo: { table: 'announcements' },
        fields: [
          { kind: 'table-field' as const, column: 'headline', label: 'Headline', required: true },
          { kind: 'table-field' as const, column: 'body', label: 'Message' },
        ],
      },
    ],
    pages: [
      homePage([{ type: 'form' as const, formRef: 'publish-announcement', ...form }, ...extra]),
    ],
  }) as const

/** The demo request at the foot of a restaurant software's landing page. */
const demoRequestApp = (form: Readonly<Record<string, unknown>>, extra: readonly unknown[] = []) =>
  ({
    name: 'classes-hosted-form-fields',
    tables: [
      {
        id: 2,
        name: 'demo_requests',
        fields: [
          { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
          { id: 2, name: 'restaurant', type: 'single-line-text' as const, required: true },
          { id: 3, name: 'email', type: 'email' as const, required: true },
          {
            id: 4,
            name: 'covers',
            type: 'single-select' as const,
            options: ['Under 40', '40 to 120', 'Over 120'],
          },
        ],
        permissions: { read: 'all', comment: 'all', create: 'all', update: 'all', delete: 'all' },
      },
    ],
    forms: [
      {
        id: 1,
        name: 'demo-request',
        title: 'Book a demo',
        access: { require: 'all' as const },
        submitTo: { table: 'demo_requests' },
        display: { submitLabel: 'Request my demo' },
        fields: [
          { kind: 'table-field' as const, column: 'name', label: 'Your name', required: true },
          {
            kind: 'table-field' as const,
            column: 'restaurant',
            label: 'Restaurant',
            required: true,
          },
          { kind: 'table-field' as const, column: 'email', label: 'Email', required: true },
          { kind: 'table-field' as const, column: 'covers', label: 'Covers a night' },
        ],
      },
    ],
    pages: [homePage([{ type: 'form' as const, formRef: 'demo-request', ...form }, ...extra])],
  }) as const

/**
 * Field notes drawn on the two surfaces with prose parts (DEC-309): a markdown
 * text on `/`, and a rich-text record field on `/notes/:slug` — each spacing
 * its paragraphs with `spacing`.
 */
const proseSpacingApp = (spacing: string) => ({
  name: 'field-notes',
  tables: [
    {
      name: 'notes',
      fields: [
        { name: 'slug', type: 'single-line-text' as const },
        { name: 'body', type: 'rich-text' as const },
      ],
      permissions: { read: 'all' as const },
    },
  ],
  pages: [
    homePage([
      {
        type: 'text',
        props: { format: 'markdown', id: 'planting-notes' },
        content: 'Spring planting notes.\n\nThe beds go in after the last frost.',
        classes: { parts: { paragraph: `${spacing} text-lg` } },
      },
    ]),
    {
      name: 'note',
      path: '/notes/:slug',
      meta: { lang: 'en-US', title: 'Note', description: 'One field note' },
      components: [
        {
          type: 'container' as const,
          dataSource: { table: 'notes', mode: 'single' as const, param: 'slug' },
          children: [
            {
              type: 'record-field' as const,
              props: { field: 'body', id: 'note-body' },
              classes: { parts: { paragraph: spacing } },
            },
          ],
        },
      ],
    },
  ],
})

/** The stored note the rich-text surface draws: two paragraphs. */
const SEED_NOTE = `INSERT INTO notes (slug, body) VALUES ('frost', '<p>Mulch the beds in October.</p><p>Uncover them after the last frost.</p>')`

/** Run `sovrium validate` against a config written out as JSON. */
const validateConfig = async (app: unknown) => {
  const configPath = await createTempConfigFile(JSON.stringify(app), 'json')
  try {
    return await captureCliCommand('validate', [configPath])
  } finally {
    await cleanupTempConfigFile(configPath)
  }
}

test.describe('US-DESIGN-COMPONENT-CLASSES-CONTENT-PARTS: classes by part inside a component', () => {
  test(
    'APP-COMPONENT-CLASSES-008: the title and description parts of a hosted form take their classes',
    { tag: ['@spec', '@domain:design'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the announcement form placed on a page, its title set at 17px
      // semibold and its description in the muted ink at 14px
      await startServerWithSchema(
        announcementApp(
          {
            classes: {
              parts: {
                title: 'text-[17px] font-semibold',
                description: 'text-sm text-muted-foreground',
              },
            },
          },
          [reference('ref-muted', 'text-muted-foreground')]
        )
      )

      // WHEN: the page loads
      await page.goto('/')

      // THEN: the form's title is 17px and semibold
      const title = page.getByRole('heading', { name: 'Publish an announcement' })
      await expect(title).toBeVisible()
      await expect(title).toHaveCSS('font-size', '17px')
      await expect(title).toHaveCSS('font-weight', '600')

      // AND: its description is 14px, in the muted ink
      const description = page.getByText('It reaches every member on their home page.')
      await expect(description).toHaveCSS('font-size', '14px')
      await expect(description).toHaveCSS('color', await refValue(page, 'ref-muted', 'color'))
    }
  )

  test(
    'APP-COMPONENT-CLASSES-009: the body, label, input, submit and error parts of a hosted form take their classes',
    { tag: ['@spec', '@domain:design'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the demo request laid out two by two, its labels at 13px, its
      // controls 40px tall, its button spanning the grid and its errors in the
      // error ink
      await startServerWithSchema(
        demoRequestApp(
          {
            classes: {
              parts: {
                body: 'grid grid-cols-2 gap-x-4 gap-y-3.5',
                label: 'text-[13px]',
                input: 'h-10 w-full',
                submit: 'col-span-full h-9',
                error: 'text-[13px] text-error',
              },
            },
          },
          [reference('ref-error', 'text-error')]
        )
      )

      // WHEN: the page is read on a desktop
      await page.setViewportSize({ width: 1280, height: 900 })
      await page.goto('/')
      const form = page.locator('form', { has: page.getByLabel('Your name') })
      await expect(form).toBeVisible()

      // THEN: the fields are laid out as a two-column grid
      await expect(form).toHaveCSS('display', 'grid')
      const name = await page.getByLabel('Your name').boundingBox()
      const restaurant = await page.getByLabel('Restaurant').boundingBox()
      expect(Math.abs((name?.y ?? 0) - (restaurant?.y ?? 1000))).toBeLessThanOrEqual(1)

      // AND: the labels are 13px, and both a text control and the select are 40px tall
      await expect(form.getByText('Covers a night', { exact: true })).toHaveCSS('font-size', '13px')
      expect(Math.round((await page.getByLabel('Email').boundingBox())?.height ?? 0)).toBe(40)
      expect(Math.round((await page.getByLabel('Covers a night').boundingBox())?.height ?? 0)).toBe(
        40
      )

      // AND: the button spans the whole grid and is 36px tall
      const submit = page.getByRole('button', { name: 'Request my demo' })
      const formBox = await form.boundingBox()
      const submitBox = await submit.boundingBox()
      expect(submitBox?.width ?? 0).toBeGreaterThan((formBox?.width ?? 0) * 0.9)
      expect(Math.round(submitBox?.height ?? 0)).toBe(36)

      // WHEN: the visitor sends the form empty
      await submit.click()

      // THEN: the reason under the name field is 13px, in the error ink
      const error = form.locator('[data-field-error="name"]')
      await expect(error).toBeVisible()
      await expect(error).toHaveCSS('font-size', '13px')
      await expect(error).toHaveCSS('color', await refValue(page, 'ref-error', 'color'))
    }
  )

  test(
    'APP-COMPONENT-CLASSES-010: a page form takes the same label, input and submit parts as a hosted form',
    { tag: ['@spec', '@domain:design'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a preferences form posting to an endpoint, styled with the part
      // names a hosted form takes
      await startServerWithSchema({
        name: 'classes-page-form-fields',
        pages: [
          homePage([
            {
              type: 'form' as const,
              endpoint: {
                url: '/api/mock/preferences',
                method: 'POST' as const,
                submitLabel: 'Save preferences',
              },
              fields: [
                { field: 'nickname', control: 'text' as const, label: 'Nickname' },
                {
                  field: 'plan',
                  control: 'select' as const,
                  label: 'Plan',
                  options: [
                    { label: 'Monthly', value: 'monthly' },
                    { label: 'Annual', value: 'annual' },
                  ],
                },
              ],
              classes: {
                parts: {
                  label: 'uppercase tracking-wider',
                  input: 'h-10',
                  submit: 'w-full',
                },
              },
            },
          ]),
        ],
      })

      // WHEN: the page is read on a desktop
      await page.setViewportSize({ width: 1280, height: 900 })
      await page.goto('/')
      const form = page.locator('form', { has: page.getByLabel('Nickname') })
      await expect(form).toBeVisible()

      // THEN: the labels are set in capitals
      await expect(form.getByText('Nickname', { exact: true })).toHaveCSS(
        'text-transform',
        'uppercase'
      )

      // AND: the text control and the select are 40px tall
      expect(Math.round((await page.getByLabel('Nickname').boundingBox())?.height ?? 0)).toBe(40)
      expect(Math.round((await page.getByLabel('Plan').boundingBox())?.height ?? 0)).toBe(40)

      // AND: the button is as wide as the form
      const formBox = await form.boundingBox()
      const submitBox = await page.getByRole('button', { name: 'Save preferences' }).boundingBox()
      expect(submitBox?.width ?? 0).toBeGreaterThan((formBox?.width ?? 0) * 0.9)
    }
  )

  test(
    'APP-COMPONENT-CLASSES-011: the frame and caption parts of a code block take their classes',
    { tag: ['@spec', '@domain:design'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a terminal snippet named by its file bar, the frame's border and
      // the bar painted in the error role so they are told apart from the defaults
      await startServerWithSchema({
        name: 'classes-code-frame',
        pages: [
          homePage([
            {
              type: 'code' as const,
              filename: 'terminal',
              content: 'sovrium start app.yaml',
              props: { language: 'bash' },
              classes: {
                parts: {
                  frame: 'border-error',
                  caption: 'h-[34px] bg-error px-3 text-[12px]',
                },
              },
            },
            reference('ref-error-border', 'border border-error'),
            reference('ref-error-ground', 'bg-error'),
          ]),
        ],
      })

      // WHEN: the page loads
      await page.goto('/')
      const frame = page.locator('figure', { hasText: 'sovrium start app.yaml' })
      await expect(frame).toBeVisible()

      // THEN: the frame's border takes the error colour
      await expect(frame).toHaveCSS(
        'border-top-color',
        await refValue(page, 'ref-error-border', 'border-top-color')
      )

      // AND: the file bar naming "terminal" is 34px tall, 12px, on the error ground
      const caption = frame.locator('figcaption', { hasText: 'terminal' })
      await expect(caption).toHaveCSS('height', '34px')
      await expect(caption).toHaveCSS('font-size', '12px')
      await expect(caption).toHaveCSS(
        'background-color',
        await refValue(page, 'ref-error-ground', 'background-color')
      )
    }
  )

  test(
    'APP-COMPONENT-CLASSES-012: the header, row and cell parts of a written table take their classes',
    { tag: ['@spec', '@domain:design'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the endpoint table of an API's home page, its header cells in
      // capitals, its rows ruled in the error colour and its cells 13px
      await startServerWithSchema({
        name: 'classes-written-table',
        pages: [
          homePage([
            {
              type: 'table' as const,
              caption: 'The tables the API serves',
              tableHeaders: ['Table', 'Fields', 'Endpoint'],
              tableRows: [
                ['projects', 'name, status, due', '/api/tables/projects/records'],
                ['tasks', 'title, project, done', '/api/tables/tasks/records'],
              ],
              classes: {
                parts: {
                  header: 'uppercase',
                  row: 'border-b border-error',
                  cell: 'text-[13px]',
                },
              },
            },
            reference('ref-error-border', 'border border-error'),
          ]),
        ],
      })

      // WHEN: the page loads
      await page.goto('/')
      const table = page.getByRole('table', { name: 'The tables the API serves' })
      await expect(table).toBeVisible()

      // THEN: every header cell is set in capitals
      await expect(table.getByRole('columnheader', { name: 'Endpoint' })).toHaveCSS(
        'text-transform',
        'uppercase'
      )

      // AND: the projects row is ruled in the error colour
      await expect(table.getByRole('row', { name: /projects/ })).toHaveCSS(
        'border-bottom-color',
        await refValue(page, 'ref-error-border', 'border-top-color')
      )

      // AND: its cells are 13px
      await expect(table.getByRole('cell', { name: '/api/tables/tasks/records' })).toHaveCSS(
        'font-size',
        '13px'
      )
    }
  )

  test(
    'APP-COMPONENT-CLASSES-013: the link part of a language switcher takes its classes',
    { tag: ['@spec', '@domain:design'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a two-language landing page whose header toggle stands 32px tall,
      // the height of the header's other controls
      await startServerWithSchema({
        name: 'classes-language-switcher',
        languages: {
          default: 'en',
          supported: [
            { code: 'en', locale: 'en-GB', label: 'English', direction: 'ltr' as const },
            { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' as const },
          ],
          fallback: 'en',
        },
        pages: [
          homePage([
            {
              type: 'container' as const,
              element: 'header' as const,
              children: [
                { type: 'text' as const, element: 'span' as const, content: 'Tablée' },
                {
                  type: 'language-switcher' as const,
                  props: { variant: 'toggle' },
                  classes: { parts: { link: 'inline-flex h-8 items-center' } },
                },
              ],
            },
          ]),
        ],
      })

      // WHEN: a visitor opens the English page
      await page.goto('/en/')

      // THEN: the link to the French page stands 32px tall
      const toFrench = page.getByRole('link', { name: 'Français' })
      await expect(toFrench).toBeVisible()
      expect(Math.round((await toFrench.boundingBox())?.height ?? 0)).toBe(32)
    }
  )

  test(
    'APP-COMPONENT-CLASSES-014: the prose parts of a rich-text record field take their classes',
    { tag: ['@spec', '@domain:design'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: an essay page drawing the stored body of the essay as prose, its
      // sections 26px, its list items indented, its quote ruled, its links in the
      // accent and its code in the mono face
      await startServerWithSchema({
        name: 'classes-rich-text-prose',
        tables: [
          {
            name: 'essays',
            fields: [
              { name: 'slug', type: 'single-line-text' as const },
              { name: 'body', type: 'rich-text' as const },
            ],
            permissions: { read: 'all' as const },
          },
        ],
        pages: [
          {
            name: 'essay',
            path: '/essays/:slug',
            meta: { lang: 'en-US', title: 'Essay', description: 'One essay' },
            components: [
              {
                type: 'container' as const,
                dataSource: { table: 'essays', mode: 'single' as const, param: 'slug' },
                children: [
                  {
                    type: 'record-field' as const,
                    props: { field: 'body', 'data-testid': 'essay-body' },
                    classes: {
                      parts: {
                        heading2: 'text-[26px]',
                        listItem: 'pl-2',
                        quote: 'border-l-[3px] border-error',
                        link: 'text-primary',
                        inlineCode: 'font-mono',
                      },
                    },
                  },
                  reference('ref-primary', 'text-primary'),
                  reference('ref-mono', 'font-mono'),
                  reference('ref-error-border', 'border border-error'),
                ],
              },
            ],
          },
        ],
      })
      await executeQuery(
        `INSERT INTO essays (slug, body) VALUES ('first-five-minutes', '<h2>The first five minutes</h2><p>Run <code>sovrium start</code> and read the <a href="/docs">quick start</a>.</p><ul><li>One binary</li><li>One file</li></ul><blockquote><p>Own the box it runs on.</p></blockquote>')`
      )

      // WHEN: the essay is read
      await page.goto('/essays/first-five-minutes')
      const body = page.getByTestId('essay-body')
      await expect(body).toBeVisible()

      // THEN: the section heading is 26px (a bare h2 takes the base layer's 24px; this field is not set with Typeset)
      await expect(body.getByRole('heading', { name: 'The first five minutes' })).toHaveCSS(
        'font-size',
        '26px'
      )

      // AND: the list items are indented by 8px
      await expect(body.getByRole('listitem').filter({ hasText: 'One binary' })).toHaveCSS(
        'padding-left',
        '8px'
      )

      // AND: the quote is ruled on its left in the error colour
      const quote = body.locator('blockquote')
      await expect(quote).toHaveCSS('border-left-width', '3px')
      await expect(quote).toHaveCSS(
        'border-left-color',
        await refValue(page, 'ref-error-border', 'border-top-color')
      )

      // AND: the link is in the accent and the code in the mono face
      await expect(body.getByRole('link', { name: 'quick start' })).toHaveCSS(
        'color',
        await refValue(page, 'ref-primary', 'color')
      )
      await expect(body.locator('code', { hasText: 'sovrium start' })).toHaveCSS(
        'font-family',
        await refValue(page, 'ref-mono', 'font-family')
      )
    }
  )

  test(
    'APP-COMPONENT-CLASSES-015: the list part of a list takes its classes',
    { tag: ['@spec', '@domain:design'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the comments under an essay, drawn as plain paragraphs rather
      // than inside the list's bordered panel
      await startServerWithSchema({
        name: 'classes-list-shell',
        tables: [
          {
            name: 'comments',
            fields: [
              { name: 'author_name', type: 'single-line-text' as const },
              { name: 'body', type: 'long-text' as const },
            ],
            permissions: { read: 'all' as const },
          },
        ],
        pages: [
          homePage([
            {
              type: 'list' as const,
              dataSource: { table: 'comments' },
              listDisplay: {
                itemTemplate: { title: '$record.author_name', subtitle: '$record.body' },
              },
              classes: { parts: { list: 'border-0 bg-transparent' } },
            },
          ]),
        ],
      })
      await executeQuery([
        "INSERT INTO comments (author_name, body) VALUES ('Inès Morel', 'We moved our CRM last spring; the backups section saved us a week.')",
        "INSERT INTO comments (author_name, body) VALUES ('Tom Becker', 'Does the licence change if we host it for a client?')",
      ])

      // WHEN: the page loads
      await page.goto('/')
      const shell = page.getByRole('list').filter({ hasText: 'Inès Morel' })
      await expect(shell).toBeVisible()

      // THEN: the list has no border and no ground of its own
      await expect(shell).toHaveCSS('border-top-width', '0px')
      await expect(shell).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
    }
  )

  test(
    'APP-COMPONENT-CLASSES-016: the grid, card, cover and body parts of a gallery take their classes, and the featured card is marked',
    { tag: ['@spec', '@domain:design'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a blog index whose cards have no frame of their own, whose
      // covers are ruled, whose card text sits flush and whose rows are 48px apart
      await startServerWithSchema({
        name: 'classes-gallery-parts',
        tables: [
          {
            name: 'posts',
            fields: [
              { name: 'title', type: 'single-line-text' as const },
              { name: 'cover', type: 'url' as const },
              { name: 'published', type: 'date' as const },
            ],
            permissions: { read: 'all' as const },
          },
        ],
        pages: [
          homePage([
            {
              type: 'gallery' as const,
              dataSource: {
                table: 'posts',
                sort: [{ field: 'published', direction: 'desc' as const }],
              },
              layout: 'grid' as const,
              gridColumns: { mobile: 1, md: 2 },
              featured: 'first' as const,
              galleryCard: {
                coverImage: '$record.cover',
                children: [
                  { type: 'text' as const, element: 'h2' as const, content: '$record.title' },
                ],
              },
              classes: {
                parts: {
                  grid: 'gap-y-12',
                  card: 'border-0 bg-transparent',
                  cover: 'border border-error',
                  body: 'p-0',
                },
              },
            },
            reference('ref-error-border', 'border border-error'),
          ]),
        ],
      })
      await executeQuery([
        "INSERT INTO posts (title, cover, published) VALUES ('Why we self-host', '/covers/self-host.avif', '2026-09-30')",
        "INSERT INTO posts (title, cover, published) VALUES ('Config is a contract', '/covers/contract.avif', '2026-09-12')",
        "INSERT INTO posts (title, cover, published) VALUES ('The cost of a SaaS exit', '/covers/exit.avif', '2026-08-28')",
      ])

      // WHEN: the index is read on a desktop
      await page.setViewportSize({ width: 1280, height: 900 })
      await page.goto('/')
      const cards = page.locator('[data-role="gallery-card"]')
      await expect(cards).toHaveCount(3)

      // THEN: the grid's rows are 48px apart
      await expect(page.locator(':has(> [data-role="gallery-card"])')).toHaveCSS('row-gap', '48px')

      // AND: a card draws no border
      const card = cards.filter({ hasText: 'Config is a contract' })
      await expect(card).toHaveCSS('border-top-width', '0px')

      // AND: its cover frame is ruled in the error colour
      await expect(card.locator(':has(> img)')).toHaveCSS(
        'border-top-color',
        await refValue(page, 'ref-error-border', 'border-top-color')
      )

      // AND: the block holding its title sits flush, with no padding
      await expect(card.locator(':has(> h2)')).toHaveCSS('padding-top', '0px')

      // AND: the first card, and only it, is marked as the featured one
      await expect(cards.filter({ hasText: 'Why we self-host' })).toHaveAttribute(
        'data-featured',
        ''
      )
      await expect(page.locator('[data-role="gallery-card"][data-featured]')).toHaveCount(1)
    }
  )

  test(
    'APP-COMPONENT-CLASSES-017: the event, day, dayNumber, columnHeader and toolbar parts of a calendar take their classes',
    { tag: ['@spec', '@domain:design'] },
    async ({ startServerWithSchema, page, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: a content calendar whose pieces are quiet chips on the raised
      // ground, whose days are on the subtle ground, and whose day numbers,
      // weekday headers and month title are set in the mono face
      await page.clock.setFixedTime(new Date('2026-10-14T09:00:00Z'))
      await startServerWithSchema({
        name: 'classes-calendar-parts',
        auth: { strategies: [{ type: 'emailAndPassword' as const }] },
        tables: [
          {
            name: 'pieces',
            fields: [
              { name: 'headline', type: 'single-line-text' as const },
              { name: 'publish_on', type: 'date' as const },
            ],
          },
        ],
        pages: [
          {
            name: 'calendar',
            path: '/calendar',
            meta: { lang: 'en-US', title: 'Content calendar', description: 'What ships when' },
            components: [
              {
                type: 'event-calendar' as const,
                dataSource: { table: 'pieces' },
                dateField: 'publish_on',
                labelField: 'headline',
                defaultView: 'month' as const,
                classes: {
                  parts: {
                    event: 'bg-card text-foreground',
                    day: 'bg-muted',
                    dayNumber: 'font-mono',
                    columnHeader: 'font-mono',
                    toolbar: 'font-mono',
                  },
                },
              },
              reference('ref-mono', 'font-mono'),
              reference('ref-raised', 'bg-card'),
              reference('ref-subtle', 'bg-muted'),
              reference('ref-ink', 'text-foreground'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin({ email: 'admin@example.com', password: 'AdminPass123!' })
      await executeQuery([
        "INSERT INTO pieces (headline, publish_on) VALUES ('Autumn pricing note', '2026-10-06')",
      ])

      // WHEN: the month is read on a desktop
      await page.setViewportSize({ width: 1280, height: 1000 })
      await page.goto('/calendar')
      const mono = await refValue(page, 'ref-mono', 'font-family')

      // THEN: the piece is drawn in the body ink
      const title = page.getByText('Autumn pricing note')
      await expect(title).toBeVisible()
      await expect(title).toHaveCSS('color', await refValue(page, 'ref-ink', 'color'))

      // AND: the element carrying the piece is on the raised ground
      const raised = await refValue(page, 'ref-raised', 'background-color')
      const grounds = await title.evaluate((element) => {
        const found: string[] = []
        for (let node: Element | null = element; node !== null; node = node.parentElement) {
          found.push(getComputedStyle(node).backgroundColor)
          if (node.getAttribute('role') === 'cell') break
        }
        return found
      })
      expect(grounds).toContain(raised)

      // AND: an empty day is on the subtle ground, and its number is in the mono face
      const day = page.getByRole('cell', { name: 'October 27, 2026', exact: true })
      await expect(day).toHaveCSS(
        'background-color',
        await refValue(page, 'ref-subtle', 'background-color')
      )
      await expect(day.getByText('27', { exact: true })).toHaveCSS('font-family', mono)

      // AND: the weekday headers and the month title are in the mono face
      await expect(page.getByRole('columnheader', { name: /^tue/i })).toHaveCSS('font-family', mono)
      await expect(
        page.locator('[data-calendar-toolbar]').getByText('October 2026', { exact: true })
      ).toHaveCSS('font-family', mono)
    }
  )

  test(
    'APP-COMPONENT-CLASSES-027: a calendar event part replaces only what its classes name, so a border class draws its border while each event keeps its option fill and ink',
    { tag: ['@spec', '@domain:design'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a sales team's calendar of meetings coloured by kind (a demo in
      // green, anything else in orange), drawn twice: as it ships, and with
      // every event ruled by a 2px black border through the `event` part
      const calendarPage = (path: string, classes?: Readonly<Record<string, unknown>>) => ({
        name: path.slice(1),
        path,
        meta: { lang: 'en-US', title: 'Meetings', description: 'The sales meetings' },
        components: [
          {
            type: 'event-calendar' as const,
            dataSource: { table: 'meetings' },
            dateField: 'starts_at',
            endDateField: 'ends_at',
            labelField: 'title',
            colorField: 'kind',
            defaultView: 'month' as const,
            ...(classes === undefined ? {} : { classes }),
          },
          reference('ref-border', 'border-2 border-black'),
        ],
      })
      await page.clock.setFixedTime(new Date('2026-12-07T09:00:00Z'))
      await startServerWithSchema({
        name: 'classes-calendar-event-border',
        tables: [
          {
            id: 1,
            name: 'meetings',
            permissions: { read: 'all' as const },
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' as const },
              { id: 2, name: 'starts_at', type: 'datetime' as const },
              { id: 3, name: 'ends_at', type: 'datetime' as const },
              {
                id: 4,
                name: 'kind',
                type: 'single-select' as const,
                options: [
                  { value: 'demo', label: 'Demo', color: '#1f7d38' },
                  { value: 'other', label: 'Other', color: '#c2410c' },
                ],
              },
            ],
          },
        ],
        pages: [
          calendarPage('/meetings'),
          calendarPage('/meetings-ruled', { parts: { event: 'border-2 border-black' } }),
        ],
      })
      await executeQuery([
        "INSERT INTO meetings (title, starts_at, ends_at, kind) VALUES ('Acme product demo', '2026-12-08T10:00:00Z', '2026-12-08T11:00:00Z', 'demo')",
        "INSERT INTO meetings (title, starts_at, ends_at, kind) VALUES ('Globex renewal call', '2026-12-10T14:00:00Z', '2026-12-10T14:30:00Z', 'other')",
      ])
      const eventOf = (title: string) =>
        page.locator('[data-component="event-calendar"] .fc-event').filter({ hasText: title })
      const look = async (title: string) => {
        const event = eventOf(title)
        await expect(event).toHaveCount(1)
        return {
          fill: await computed(event, 'background-color'),
          ink: await computed(event.getByText(title, { exact: true }), 'color'),
        }
      }

      // WHEN: the month is read as it ships (the control)
      await page.goto('/meetings')
      const shipped = {
        demo: await look('Acme product demo'),
        other: await look('Globex renewal call'),
      }

      // THEN: each meeting is filled with its kind's colour
      expect(shipped.demo.fill).toBe('rgb(31, 125, 56)')
      expect(shipped.other.fill).toBe('rgb(194, 65, 12)')

      // WHEN: the same month is read with the bordered event part
      await page.goto('/meetings-ruled')
      const ruled = {
        demo: await look('Acme product demo'),
        other: await look('Globex renewal call'),
      }

      // THEN: each meeting keeps its kind's fill and the ink drawn on it
      expect(ruled.demo).toEqual(shipped.demo)
      expect(ruled.other).toEqual(shipped.other)

      // AND: each is ruled by the border its class names
      const width = await refValue(page, 'ref-border', 'border-top-width')
      const colour = await refValue(page, 'ref-border', 'border-top-color')
      expect(width).toBe('2px')
      for (const title of ['Acme product demo', 'Globex renewal call']) {
        await expect(eventOf(title)).toHaveCSS('border-top-width', width)
        await expect(eventOf(title)).toHaveCSS('border-top-color', colour)
      }
    }
  )

  test(
    'APP-COMPONENT-CLASSES-020: the copy part of a code block takes its classes, set once for the app or on one block',
    { tag: ['@spec', '@domain:design'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: an app that turns every code block's copy button into a pill
      // ruled in the error colour, once, in design.components, and a second
      // block that also paints its own copy button on the error ground
      await startServerWithSchema({
        name: 'classes-code-copy',
        design: {
          components: {
            code: { parts: { copy: 'rounded-full border border-error' } },
          },
        },
        pages: [
          homePage([
            {
              type: 'code' as const,
              filename: 'install.sh',
              content: 'bun install',
              props: { language: 'bash' },
            },
            {
              type: 'code' as const,
              filename: 'start.sh',
              content: 'sovrium start app.yaml',
              props: { language: 'bash' },
              classes: { parts: { copy: 'bg-error' } },
            },
            reference('ref-error-border', 'border border-error'),
            reference('ref-pill', 'rounded-full'),
            reference('ref-error-ground', 'bg-error'),
          ]),
        ],
      })

      // WHEN: the page loads
      await page.goto('/')
      const installCopy = page
        .locator('figure', { hasText: 'bun install' })
        .getByRole('button', { name: /copy/i })
      const startCopy = page
        .locator('figure', { hasText: 'sovrium start app.yaml' })
        .getByRole('button', { name: /copy/i })
      await expect(installCopy).toBeVisible()
      await expect(startCopy).toBeVisible()

      // THEN: both copy buttons take the app-wide part: a pill, ruled in the error colour
      for (const button of [installCopy, startCopy]) {
        await expect(button).toHaveCSS(
          'border-top-color',
          await refValue(page, 'ref-error-border', 'border-top-color')
        )
        await expect(button).toHaveCSS(
          'border-top-left-radius',
          await refValue(page, 'ref-pill', 'border-top-left-radius')
        )
      }

      // AND: only the block that named the part itself sits on the error ground
      const errorGround = await refValue(page, 'ref-error-ground', 'background-color')
      await expect(startCopy).toHaveCSS('background-color', errorGround)
      expect(await computed(installCopy, 'background-color')).not.toBe(errorGround)

      // AND: the part restyles the button without replacing it: it keeps its
      // slot and still names the action
      await expect(installCopy).toHaveAttribute('data-slot', 'code-block-copy-button')
    }
  )

  // The file's one regression walks every criterion of the file.
  test(
    'APP-COMPONENT-CLASSES-PARTS-REGRESSION: an author styles the inner parts of a form, a code block, a written table, a language switcher, a rich-text field, a list, a gallery and a calendar by name',
    { tag: ['@regression', '@domain:design'] },
    async ({ startServerWithSchema, page, executeQuery, createAuthenticatedAdmin, signIn }) => {
      // Each step boots the configuration its @spec test declares.
      await test.step('APP-COMPONENT-CLASSES-008: the title and description parts of a hosted form take their classes', async () => {
        await startServerWithSchema(
          announcementApp(
            {
              classes: {
                parts: {
                  title: 'text-[17px] font-semibold',
                  description: 'text-sm text-muted-foreground',
                },
              },
            },
            [reference('ref-muted', 'text-muted-foreground')]
          )
        )
        await page.goto('/')
        const title = page.getByRole('heading', { name: 'Publish an announcement' })
        await expect(title).toHaveCSS('font-size', '17px')
        await expect(title).toHaveCSS('font-weight', '600')
        const description = page.getByText('It reaches every member on their home page.')
        await expect(description).toHaveCSS('color', await refValue(page, 'ref-muted', 'color'))
      })

      await test.step('APP-COMPONENT-CLASSES-009: the body, label, input, submit and error parts of a hosted form take their classes', async () => {
        await emptyAppTables(executeQuery)
        await startServerWithSchema(
          demoRequestApp(
            {
              classes: {
                parts: {
                  body: 'grid grid-cols-2 gap-x-4 gap-y-3.5',
                  label: 'text-[13px]',
                  input: 'h-10 w-full',
                  submit: 'col-span-full h-9',
                  error: 'text-[13px] text-error',
                },
              },
            },
            [reference('ref-error', 'text-error')]
          )
        )
        await page.setViewportSize({ width: 1280, height: 900 })
        await page.goto('/')
        const form = page.locator('form', { has: page.getByLabel('Your name') })
        await expect(form).toHaveCSS('display', 'grid')
        expect(Math.round((await page.getByLabel('Email').boundingBox())?.height ?? 0)).toBe(40)
        await page.getByRole('button', { name: 'Request my demo' }).click()
        await expect(form.locator('[data-field-error="name"]')).toHaveCSS(
          'color',
          await refValue(page, 'ref-error', 'color')
        )
      })

      await test.step('APP-COMPONENT-CLASSES-010: a page form takes the same label, input and submit parts as a hosted form', async () => {
        await emptyAppTables(executeQuery)
        await startServerWithSchema({
          name: 'classes-page-form-fields',
          pages: [
            homePage([
              {
                type: 'form' as const,
                endpoint: {
                  url: '/api/mock/preferences',
                  method: 'POST' as const,
                  submitLabel: 'Save preferences',
                },
                fields: [{ field: 'nickname', control: 'text' as const, label: 'Nickname' }],
                classes: { parts: { label: 'uppercase tracking-wider', input: 'h-10' } },
              },
            ]),
          ],
        })
        await page.goto('/')
        expect(Math.round((await page.getByLabel('Nickname').boundingBox())?.height ?? 0)).toBe(40)
      })

      await test.step('APP-COMPONENT-CLASSES-021: the root part of a form placed by reference lands on the element that names the form', async () => {
        await startServerWithSchema(
          {
            ...announcementApp({ classes: { parts: { root: 'p-6', body: 'grid gap-y-5' } } }, [
              {
                type: 'form' as const,
                endpoint: {
                  url: '/api/mock/preferences',
                  method: 'POST' as const,
                  submitLabel: 'Save preferences',
                },
                fields: [{ field: 'nickname', control: 'text' as const, label: 'Nickname' }],
              },
            ]),
            design: { components: { form: { parts: { root: 'border-2 border-solid' } } } },
          },
          { freshDatabase: true }
        )
        await page.goto('/')
        const forms = page.locator('[data-component-type="form"]')
        const announcement = forms.filter({ has: page.getByLabel('Headline') })
        const preferences = forms.filter({ has: page.getByLabel('Nickname') })
        await expect(announcement).toHaveCSS('border-top-width', '2px')
        await expect(announcement).toHaveCSS('padding-top', '24px')
        await expect(preferences).toHaveCSS('border-top-width', '2px')
        const body = announcement.locator('form')
        await expect(body).toHaveCSS('row-gap', '20px')
        await expect(body).not.toHaveCSS('padding-top', '24px')
      })

      await test.step('APP-COMPONENT-CLASSES-022: the content and item parts of a navigation menu reach its open panel, though the panel is drawn outside the menu', async () => {
        await startServerWithSchema(
          {
            name: 'agency-site',
            design: {
              components: {
                'navigation-menu': {
                  parts: { content: 'border-2 border-solid', item: 'border-l-4 border-solid' },
                },
              },
            },
            pages: [
              homePage([
                {
                  type: 'navigation-menu' as const,
                  props: { 'aria-label': 'Main' },
                  classes: { parts: { root: 'tracking-widest', content: 'rounded-none' } },
                  navItems: [
                    {
                      label: 'Services',
                      children: [
                        { label: 'Managed Hosting', href: '/services/hosting' },
                        { label: 'Migrations', href: '/services/migrations' },
                      ],
                    },
                    { label: 'Pricing', href: '/pricing' },
                  ],
                },
              ]),
            ],
          },
          { freshDatabase: true }
        )
        await page.goto('/')
        const trigger = page.getByRole('button', { name: 'Services' })
        await trigger.click()
        await expect(trigger).toHaveAttribute('aria-expanded', 'true')
        const panel = page.locator('[data-slot="navigation-menu-content"]')
        await expect(panel).toBeVisible()
        await expect(panel).toHaveCSS('border-top-width', '2px')
        await expect(panel).toHaveCSS('border-top-left-radius', '0px')
        await expect(panel.getByRole('link', { name: /Migrations/ })).toHaveCSS(
          'border-left-width',
          '4px'
        )
        await expect(panel).not.toHaveClass(/(^|\s)tracking-widest(\s|$)/)
      })

      await test.step('APP-COMPONENT-CLASSES-023: the content and item parts of a dropdown menu reach its open panel, though the panel is drawn outside the menu', async () => {
        await startServerWithSchema(
          {
            name: 'agency-site',
            design: {
              components: {
                'dropdown-menu': {
                  parts: { content: 'border-2 border-solid', item: 'border-l-4 border-solid' },
                },
              },
            },
            pages: [
              homePage([
                {
                  type: 'dropdown-menu' as const,
                  triggerLabel: 'Get started',
                  props: { id: 'header-cta' },
                  classes: { parts: { root: 'tracking-widest', content: 'rounded-none' } },
                  menuItems: [
                    {
                      label: 'Start free trial',
                      action: { type: 'navigate' as const, path: '/signup' },
                    },
                    {
                      label: 'Book a demo',
                      action: { type: 'navigate' as const, path: '/demo' },
                    },
                  ],
                },
              ]),
            ],
          },
          { freshDatabase: true }
        )
        await page.goto('/')
        const trigger = page.locator('#header-cta')
        await expect(trigger).toBeEnabled()
        await trigger.click()
        const panel = page.locator('[data-slot="dropdown-menu-content"]')
        await expect(panel).toBeVisible()
        await expect(panel).toHaveCSS('border-top-width', '2px')
        await expect(panel).toHaveCSS('border-top-left-radius', '0px')
        await expect(page.getByRole('menuitem', { name: 'Book a demo' })).toHaveCSS(
          'border-left-width',
          '4px'
        )
        await expect(panel).not.toHaveClass(/(^|\s)tracking-widest(\s|$)/)
      })

      await test.step('APP-COMPONENT-CLASSES-024: the summary part styles the error banner of a form placed by reference', async () => {
        await startServerWithSchema(
          {
            name: 'idea-box',
            design: { components: { form: { parts: { summary: 'border-4 border-solid' } } } },
            tables: [
              {
                id: 1,
                name: 'ideas',
                fields: [{ id: 1, name: 'message', type: 'long-text' as const, required: true }],
                permissions: { read: 'all', create: 'all' } as const,
              },
            ],
            forms: [
              {
                id: 1,
                name: 'idea',
                title: 'Share an idea',
                submitTo: { table: 'ideas' },
                onError: { type: 'message' as const, message: 'Not sent. Check the fields.' },
                fields: [
                  {
                    kind: 'table-field' as const,
                    column: 'message',
                    label: 'Idea',
                    required: true,
                  },
                ],
              },
            ],
            pages: [
              homePage([
                { type: 'form' as const, formRef: 'idea', classes: { parts: { summary: 'p-6' } } },
              ]),
            ],
          },
          { freshDatabase: true }
        )
        await page.goto('/')
        await page.getByRole('button', { name: 'Submit' }).click()
        const banner = page.getByRole('alert').filter({ hasText: 'Not sent. Check the fields.' })
        await expect(banner).toBeVisible()
        await expect(banner).toHaveCSS('border-top-width', '4px')
        await expect(banner).toHaveCSS('padding-top', '24px')
      })

      await test.step('APP-COMPONENT-CLASSES-026: the summary part styles a sign-in form’s error summary', async () => {
        await startServerWithSchema(
          {
            name: 'idea-box',
            auth: { strategies: [{ type: 'emailAndPassword' as const }] },
            design: { components: { form: { parts: { summary: 'border-4 border-solid' } } } },
            pages: [
              {
                name: 'sign-in',
                path: '/sign-in',
                meta: { lang: 'en-US', title: 'Sign in', description: 'Sign in to the studio' },
                components: [
                  {
                    type: 'form' as const,
                    props: { id: 'sign-in' },
                    action: {
                      type: 'auth' as const,
                      method: 'login' as const,
                      strategy: 'email' as const,
                    },
                  },
                ],
              },
            ],
          },
          { freshDatabase: true }
        )
        await page.goto('/sign-in')
        await waitForIslandReady(page, '[data-island="auth-form"]')
        const signIn = page.locator('#sign-in')
        await signIn.locator('button[type="submit"]').click()
        const summary = signIn.getByTestId('error-summary')
        await expect(summary).toBeVisible()
        await expect(summary).toHaveCSS('border-top-width', '4px')
      })

      await test.step('APP-COMPONENT-CLASSES-025: a success page draws its actions as the app’s buttons, the first in the default variant and the others outlined', async () => {
        await startServerWithSchema(
          {
            name: 'idea-box',
            design: {
              components: {
                button: {
                  parts: { root: 'rounded-none' },
                  variants: { outline: { root: 'border-4 border-solid' } },
                },
              },
            },
            tables: [
              {
                id: 1,
                name: 'ideas',
                fields: [{ id: 1, name: 'message', type: 'long-text' as const, required: true }],
                permissions: { read: 'all', create: 'all' } as const,
              },
            ],
            forms: [
              {
                id: 1,
                name: 'idea',
                title: 'Share an idea',
                submitTo: { table: 'ideas' },
                onSuccess: {
                  type: 'successPage' as const,
                  title: 'Thanks',
                  actions: [
                    { label: 'Send another', action: 'reset' as const },
                    { label: 'Home', action: 'navigate' as const, url: '/' },
                  ],
                },
                fields: [
                  {
                    kind: 'table-field' as const,
                    column: 'message',
                    label: 'Idea',
                    required: true,
                  },
                ],
              },
            ],
            pages: [homePage([{ type: 'form' as const, formRef: 'idea' }])],
          },
          { freshDatabase: true }
        )
        await page.goto('/')
        await page.getByLabel('Idea').fill('A quiet room for phone calls')
        await page.getByRole('button', { name: 'Submit' }).click()
        await expect(page.getByRole('heading', { name: 'Thanks' })).toBeVisible()
        const another = page.getByRole('button', { name: 'Send another' })
        const home = page.getByRole('button', { name: 'Home' })
        await expect(another).toHaveCSS('border-top-left-radius', '0px')
        await expect(home).toHaveCSS('border-top-width', '4px')
        await expect(another).not.toHaveCSS('border-top-width', '4px')
        await another.click()
        await expect(page.getByLabel('Idea')).toHaveValue('')
      })

      await test.step('APP-COMPONENT-CLASSES-011: the frame and caption parts of a code block take their classes', async () => {
        await emptyAppTables(executeQuery)
        await startServerWithSchema({
          name: 'classes-code-frame',
          pages: [
            homePage([
              {
                type: 'code' as const,
                filename: 'terminal',
                content: 'sovrium start app.yaml',
                props: { language: 'bash' },
                classes: { parts: { frame: 'border-error', caption: 'h-[34px] text-[12px]' } },
              },
            ]),
          ],
        })
        await page.goto('/')
        const caption = page.locator('figure figcaption', { hasText: 'terminal' })
        await expect(caption).toHaveCSS('height', '34px')
      })

      await test.step('APP-COMPONENT-CLASSES-020: the copy part of a code block takes its classes, set once for the app or on one block', async () => {
        await emptyAppTables(executeQuery)
        await startServerWithSchema({
          name: 'classes-code-copy',
          design: {
            components: {
              code: { parts: { copy: 'rounded-full border border-error' } },
            },
          },
          pages: [
            homePage([
              {
                type: 'code' as const,
                filename: 'install.sh',
                content: 'bun install',
                props: { language: 'bash' },
              },
              {
                type: 'code' as const,
                filename: 'start.sh',
                content: 'sovrium start app.yaml',
                props: { language: 'bash' },
                classes: { parts: { copy: 'bg-error' } },
              },
              reference('ref-pill', 'rounded-full'),
              reference('ref-error-ground', 'bg-error'),
            ]),
          ],
        })
        await page.goto('/')
        const installCopy = page
          .locator('figure', { hasText: 'bun install' })
          .getByRole('button', { name: /copy/i })
        const startCopy = page
          .locator('figure', { hasText: 'sovrium start app.yaml' })
          .getByRole('button', { name: /copy/i })
        const pill = await refValue(page, 'ref-pill', 'border-top-left-radius')
        await expect(installCopy).toHaveCSS('border-top-left-radius', pill)
        await expect(startCopy).toHaveCSS('border-top-left-radius', pill)
        await expect(startCopy).toHaveCSS(
          'background-color',
          await refValue(page, 'ref-error-ground', 'background-color')
        )
      })

      await test.step('APP-COMPONENT-CLASSES-012: the header, row and cell parts of a written table take their classes', async () => {
        await emptyAppTables(executeQuery)
        await startServerWithSchema({
          name: 'classes-written-table',
          pages: [
            homePage([
              {
                type: 'table' as const,
                caption: 'The tables the API serves',
                tableHeaders: ['Table', 'Endpoint'],
                tableRows: [['projects', '/api/tables/projects/records']],
                classes: { parts: { header: 'uppercase', cell: 'text-[13px]' } },
              },
            ]),
          ],
        })
        await page.goto('/')
        const table = page.getByRole('table', { name: 'The tables the API serves' })
        await expect(table.getByRole('columnheader', { name: 'Endpoint' })).toHaveCSS(
          'text-transform',
          'uppercase'
        )
      })

      await test.step('APP-COMPONENT-CLASSES-013: the link part of a language switcher takes its classes', async () => {
        await emptyAppTables(executeQuery)
        await startServerWithSchema({
          name: 'classes-language-switcher',
          languages: {
            default: 'en',
            supported: [
              { code: 'en', locale: 'en-GB', label: 'English', direction: 'ltr' as const },
              { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' as const },
            ],
            fallback: 'en',
          },
          pages: [
            homePage([
              {
                type: 'language-switcher' as const,
                props: { variant: 'toggle' },
                classes: { parts: { link: 'inline-flex h-8 items-center' } },
              },
            ]),
          ],
        })
        await page.goto('/en/')
        const toFrench = page.getByRole('link', { name: 'Français' })
        expect(Math.round((await toFrench.boundingBox())?.height ?? 0)).toBe(32)
      })

      await test.step('APP-COMPONENT-CLASSES-014: the prose parts of a rich-text record field take their classes', async () => {
        await emptyAppTables(executeQuery)
        await startServerWithSchema({
          name: 'classes-rich-text-prose',
          tables: [
            {
              name: 'essays',
              fields: [
                { name: 'slug', type: 'single-line-text' as const },
                { name: 'body', type: 'rich-text' as const },
              ],
              permissions: { read: 'all' as const },
            },
          ],
          pages: [
            {
              name: 'essay',
              path: '/essays/:slug',
              meta: { lang: 'en-US', title: 'Essay', description: 'One essay' },
              components: [
                {
                  type: 'container' as const,
                  dataSource: { table: 'essays', mode: 'single' as const, param: 'slug' },
                  children: [
                    {
                      type: 'record-field' as const,
                      props: { field: 'body', 'data-testid': 'essay-body' },
                      classes: { parts: { heading2: 'text-[26px]' } },
                    },
                  ],
                },
              ],
            },
          ],
        })
        await executeQuery(
          `INSERT INTO essays (slug, body) VALUES ('first-five-minutes', '<h2>The first five minutes</h2><p>One binary.</p>')`
        )
        await page.goto('/essays/first-five-minutes')
        await expect(
          page.getByTestId('essay-body').getByRole('heading', { name: 'The first five minutes' })
        ).toHaveCSS('font-size', '26px')
      })

      await test.step('APP-COMPONENT-CLASSES-015: the list part of a list takes its classes', async () => {
        await emptyAppTables(executeQuery)
        await startServerWithSchema({
          name: 'classes-list-shell',
          tables: [
            {
              name: 'comments',
              fields: [{ name: 'author_name', type: 'single-line-text' as const }],
              permissions: { read: 'all' as const },
            },
          ],
          pages: [
            homePage([
              {
                type: 'list' as const,
                dataSource: { table: 'comments' },
                listDisplay: { itemTemplate: { title: '$record.author_name' } },
                classes: { parts: { list: 'border-0 bg-transparent' } },
              },
            ]),
          ],
        })
        await executeQuery("INSERT INTO comments (author_name) VALUES ('Inès Morel')")
        await page.goto('/')
        await expect(page.getByRole('list').filter({ hasText: 'Inès Morel' })).toHaveCSS(
          'border-top-width',
          '0px'
        )
      })

      await test.step('APP-COMPONENT-CLASSES-019: the list part of a list drawn from its children takes its classes', async () => {
        await emptyAppTables(executeQuery)
        await startServerWithSchema(appsDirectory({ parts: { list: 'flex flex-col gap-2' } }))
        await executeQuery("INSERT INTO apps (name) VALUES ('Invoicing')")
        await page.goto('/')
        const list = page.getByRole('list', { name: 'Apps' })
        await expect(list.getByText('Invoicing')).toBeVisible()
        await expect(list).toHaveClass(/(^|\s)flex-col(\s|$)/)
        expect(await computed(list, 'flex-direction')).toBe(
          await refValue(page, 'ref-flex-column', 'flex-direction')
        )

        await startServerWithSchema(appsDirectory(), { freshDatabase: true })
        await executeQuery("INSERT INTO apps (name) VALUES ('Invoicing')")
        await page.goto('/')
        const plain = page.getByRole('list', { name: 'Apps' })
        await expect(plain.getByText('Invoicing')).toBeVisible()
        await expect(plain).not.toHaveAttribute('class', /\S/)
      })

      await test.step('APP-COMPONENT-CLASSES-016:the grid, card, cover and body parts of a gallery take their classes, and the featured card is marked', async () => {
        await emptyAppTables(executeQuery)
        await startServerWithSchema({
          name: 'classes-gallery-parts',
          tables: [
            {
              name: 'posts',
              fields: [
                { name: 'title', type: 'single-line-text' as const },
                { name: 'cover', type: 'url' as const },
              ],
              permissions: { read: 'all' as const },
            },
          ],
          pages: [
            homePage([
              {
                type: 'gallery' as const,
                dataSource: { table: 'posts' },
                layout: 'grid' as const,
                gridColumns: { mobile: 1, md: 2 },
                featured: 'first' as const,
                galleryCard: {
                  coverImage: '$record.cover',
                  children: [
                    { type: 'text' as const, element: 'h2' as const, content: '$record.title' },
                  ],
                },
                classes: { parts: { card: 'border-0 bg-transparent', body: 'p-0' } },
              },
            ]),
          ],
        })
        await executeQuery([
          "INSERT INTO posts (title, cover) VALUES ('Why we self-host', '/covers/self-host.avif')",
          "INSERT INTO posts (title, cover) VALUES ('Config is a contract', '/covers/contract.avif')",
        ])
        await page.goto('/')
        const card = page.locator('[data-role="gallery-card"]', { hasText: 'Config is a contract' })
        await expect(card).toHaveCSS('border-top-width', '0px')
        await expect(page.locator('[data-role="gallery-card"][data-featured]')).toHaveCount(1)
      })

      await test.step('APP-COMPONENT-CLASSES-017: the event, day, dayNumber, columnHeader and toolbar parts of a calendar take their classes', async () => {
        await emptyAppTables(executeQuery)
        await page.clock.setFixedTime(new Date('2026-10-14T09:00:00Z'))
        await startServerWithSchema({
          name: 'classes-calendar-parts',
          auth: { strategies: [{ type: 'emailAndPassword' as const }] },
          tables: [
            {
              name: 'pieces',
              fields: [
                { name: 'headline', type: 'single-line-text' as const },
                { name: 'publish_on', type: 'date' as const },
              ],
            },
          ],
          pages: [
            {
              name: 'calendar',
              path: '/calendar',
              meta: { lang: 'en-US', title: 'Content calendar', description: 'What ships when' },
              components: [
                {
                  type: 'event-calendar' as const,
                  dataSource: { table: 'pieces' },
                  dateField: 'publish_on',
                  labelField: 'headline',
                  defaultView: 'month' as const,
                  classes: { parts: { dayNumber: 'font-mono', columnHeader: 'font-mono' } },
                },
                reference('ref-mono', 'font-mono'),
              ],
            },
          ],
        })
        await createAuthenticatedAdmin({ email: 'admin@example.com', password: 'AdminPass123!' })
        await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })
        await page.setViewportSize({ width: 1280, height: 1000 })
        await page.goto('/calendar')
        await expect(page.getByRole('columnheader', { name: /^tue/i })).toHaveCSS(
          'font-family',
          await refValue(page, 'ref-mono', 'font-family')
        )
      })

      await test.step('APP-COMPONENT-CLASSES-027: a border class on the event part keeps each event option fill', async () => {
        await emptyAppTables(executeQuery)
        await page.clock.setFixedTime(new Date('2026-12-07T09:00:00Z'))
        await startServerWithSchema({
          name: 'classes-calendar-event-border',
          tables: [
            {
              name: 'meetings',
              permissions: { read: 'all' as const },
              fields: [
                { name: 'title', type: 'single-line-text' as const },
                { name: 'starts_at', type: 'datetime' as const },
                { name: 'ends_at', type: 'datetime' as const },
                {
                  name: 'kind',
                  type: 'single-select' as const,
                  options: [{ value: 'demo', label: 'Demo', color: '#1f7d38' }],
                },
              ],
            },
          ],
          pages: [
            {
              name: 'meetings-ruled',
              path: '/meetings-ruled',
              meta: { lang: 'en-US', title: 'Meetings', description: 'The sales meetings' },
              components: [
                {
                  type: 'event-calendar' as const,
                  dataSource: { table: 'meetings' },
                  dateField: 'starts_at',
                  endDateField: 'ends_at',
                  labelField: 'title',
                  colorField: 'kind',
                  defaultView: 'month' as const,
                  classes: { parts: { event: 'border-2 border-black' } },
                },
              ],
            },
          ],
        })
        await executeQuery([
          "INSERT INTO meetings (title, starts_at, ends_at, kind) VALUES ('Acme product demo', '2026-12-08T10:00:00Z', '2026-12-08T11:00:00Z', 'demo')",
        ])
        await page.goto('/meetings-ruled')
        const event = page
          .locator('[data-component="event-calendar"] .fc-event')
          .filter({ hasText: 'Acme product demo' })
        await expect(event).toHaveCSS('background-color', 'rgb(31, 125, 56)')
        await expect(event).toHaveCSS('border-top-width', '2px')
      })

      await test.step('APP-COMPONENT-CLASSES-028: a page form bound to a record and the record sheet take the form’s input part', async () => {
        await startServerWithSchema(
          {
            name: 'client-book',
            tables: [
              {
                id: 1,
                name: 'clients',
                fields: [{ id: 1, name: 'name', type: 'single-line-text' as const }],
                permissions: {
                  read: 'all' as const,
                  create: 'all' as const,
                  update: 'all' as const,
                },
              },
            ],
            forms: [
              {
                id: 1,
                name: 'new-client',
                title: 'New client',
                path: '/new-client',
                submitTo: { table: 'clients' },
                fields: [{ kind: 'table-field' as const, column: 'name' }],
              },
            ],
            design: {
              components: { form: { parts: { input: 'h-12 border-2 text-base md:text-base' } } },
            },
            pages: [
              clientPage('formref', '/', [{ type: 'form' as const, formRef: 'new-client' }]),
              clientPage('edit', '/clients/:id', [
                {
                  type: 'form' as const,
                  dataSource: { table: 'clients', mode: 'single' as const, param: 'id' },
                  action: { type: 'crud' as const, operation: 'update' as const, table: 'clients' },
                  fields: [{ field: 'name' }],
                },
              ]),
              clientPage('book', '/book', [
                {
                  type: 'button' as const,
                  label: 'New client',
                  action: { action: 'openSheet' as const, component: 'client-sheet' },
                },
                {
                  type: 'sheet' as const,
                  id: 'client-sheet',
                  dataSource: { table: 'clients' },
                  title: 'Client',
                },
              ]),
            ],
          },
          { freshDatabase: true }
        )
        const created = await page.request.post('/api/tables/clients/records', {
          data: { fields: { name: 'Ada Lovelace' } },
        })
        expect(created.status()).toBe(201)
        const id = String(((await created.json()) as { id: string | number }).id)
        const nameInput = page.locator('input[name="name"]')
        for (const [where, path, value] of [
          ['the form placed by reference', '/', undefined],
          ['the page form bound to a client', `/clients/${id}`, 'Ada Lovelace'],
          ['the record sheet, creating', '/book?record=new&drawer=client-sheet', undefined],
          ['the record sheet, editing', `/book?record=${id}&drawer=client-sheet`, 'Ada Lovelace'],
        ] as const) {
          await page.goto(path)
          if (value !== undefined) await expect(nameInput, where).toHaveValue(value)
          await expect(nameInput, where).toBeVisible()
          await expect(nameInput, where).toHaveCSS('height', '48px')
          await expect(nameInput, where).toHaveCSS('border-top-width', '2px')
          await expect(nameInput, where).toHaveCSS('font-size', '16px')
        }
      })

      await test.step('APP-COMPONENT-CLASSES-029: every control of a page form bound to a record and of the record sheet takes the form’s input part', async () => {
        await startServerWithSchema(
          {
            name: 'client-book',
            tables: [
              {
                id: 1,
                name: 'managers',
                fields: [{ id: 1, name: 'name', type: 'single-line-text' as const }],
                permissions: { read: 'all' as const, create: 'all' as const },
              },
              {
                id: 2,
                name: 'clients',
                fields: [
                  { id: 1, name: 'name', type: 'single-line-text' as const },
                  { id: 2, name: 'notes', type: 'long-text' as const },
                  { id: 3, name: 'budget', type: 'integer' as const },
                  {
                    id: 4,
                    name: 'tier',
                    type: 'single-select' as const,
                    options: ['Bronze', 'Silver', 'Gold'],
                  },
                  {
                    id: 5,
                    name: 'manager',
                    type: 'relationship' as const,
                    relatedTable: 'managers',
                    relationType: 'many-to-one' as const,
                    displayField: 'name',
                  },
                ],
                permissions: {
                  read: 'all' as const,
                  create: 'all' as const,
                  update: 'all' as const,
                },
              },
            ],
            design: {
              components: { form: { parts: { input: 'border-2 text-base md:text-base' } } },
            },
            pages: [
              clientPage('edit', '/clients/:id', [
                {
                  type: 'form' as const,
                  dataSource: { table: 'clients', mode: 'single' as const, param: 'id' },
                  action: { type: 'crud' as const, operation: 'update' as const, table: 'clients' },
                  fields: [
                    { field: 'name' },
                    { field: 'notes' },
                    { field: 'budget' },
                    { field: 'tier' },
                    { field: 'manager' },
                  ],
                },
              ]),
              clientPage('book', '/book', [
                {
                  type: 'sheet' as const,
                  id: 'client-sheet',
                  dataSource: { table: 'clients' },
                  title: 'Client',
                },
              ]),
            ],
          },
          { freshDatabase: true }
        )
        const manager = await page.request.post('/api/tables/managers/records', {
          data: { fields: { name: 'Grace Hopper' } },
        })
        expect(manager.status()).toBe(201)
        const managerId = ((await manager.json()) as { id: string | number }).id
        const created = await page.request.post('/api/tables/clients/records', {
          data: {
            fields: {
              name: 'Ada Lovelace',
              notes: 'Prefers invoices by post.',
              budget: 12_000,
              tier: 'Gold',
              manager: managerId,
            },
          },
        })
        expect(created.status()).toBe(201)
        const id = String(((await created.json()) as { id: string | number }).id)
        const controls = [
          ['the long text', page.locator('textarea[name="notes"]')],
          ['the number', page.locator('input[name="budget"]')],
          ['the choice', page.getByRole('combobox', { name: /tier/i })],
          ['the link to a manager', page.getByRole('combobox', { name: /manager/i })],
        ] as const
        for (const [where, path] of [
          ['the page form bound to a client', `/clients/${id}`],
          ['the record sheet, editing', `/book?record=${id}&drawer=client-sheet`],
        ] as const) {
          await page.goto(path)
          await expect(page.locator('textarea[name="notes"]'), where).toHaveValue(
            'Prefers invoices by post.'
          )
          for (const [what, control] of controls) {
            await expect(control, `${where}: ${what}`).toBeVisible()
            await expect
              .poll(() => boxOf(control), { message: `${where}: ${what}` })
              .toEqual({ border: '2px', text: '16px' })
          }
        }
      })

      await test.step('APP-COMPONENT-CLASSES-030: a page form bound to a record takes the form’s body, label, submit, error and summary parts', async () => {
        await startServerWithSchema(clientDeskApp(), { freshDatabase: true })
        const created = await page.request.post('/api/tables/clients/records', {
          data: { fields: { name: 'Ada Lovelace', code: 'ADA-01' } },
        })
        expect(created.status()).toBe(201)
        const id = String(((await created.json()) as { id: string | number }).id)
        await page.goto('/')
        const placed = page.locator('form', { has: page.getByLabel('Name') })
        await expect(placed).toHaveCSS('row-gap', '22px')
        await page.goto(`/clients/${id}`)
        const code = page.locator('input[name="code"]')
        await expect(code).toHaveValue('ADA-01')
        const form = page.locator('form', { has: code })
        await expect(form).toHaveCSS('row-gap', '22px')
        await expect(form.locator('label').first()).toHaveCSS('text-transform', 'uppercase')
        const submit = form.locator('button[type="submit"]')
        await expect(submit).toHaveCSS('border-top-left-radius', '0px')
        await code.fill('TBD')
        await submit.click()
        const refusal = form.locator('[data-slot="field-error"]', {
          hasText: 'Give the client a real account code.',
        })
        await expect(refusal).toHaveCSS('font-size', '13px')
        await expect(form.locator('[data-error-summary]')).toHaveCSS('border-top-width', '4px')
      })

      await test.step('APP-COMPONENT-CLASSES-031: the record sheet takes the form’s parts, one refusal message each', async () => {
        const created = await page.request.post('/api/tables/clients/records', {
          data: { fields: { name: 'Grace Hopper', code: 'GRH-02' } },
        })
        expect(created.status()).toBe(201)
        const id = String(((await created.json()) as { id: string | number }).id)
        const sheet = page.getByRole('dialog')
        const message = sheet.getByText('Give the client a real account code.', { exact: true })
        await page.goto('/book?record=new&drawer=client-sheet')
        await expect(sheet.getByText('name', { exact: true })).toHaveCSS(
          'text-transform',
          'uppercase'
        )
        await expect(sheet.getByRole('button', { name: 'Save' })).toHaveCSS(
          'border-top-left-radius',
          '0px'
        )
        await sheet.locator('input[name="name"]').fill('Katherine Johnson')
        await sheet.locator('input[name="code"]').fill('TBD')
        await sheet.getByRole('button', { name: 'Save' }).click()
        await expect(message).toHaveCount(1)
        await expect(message).toHaveCSS('font-size', '13px')
        await page.goto(`/book?record=${id}&drawer=client-sheet`)
        await expect(sheet.locator('input[name="code"]')).toHaveValue('GRH-02')
        await sheet.locator('input[name="code"]').fill('TBD')
        await sheet.getByRole('button', { name: 'Save' }).click()
        await expect(message).toHaveCount(1)
        await expect(message).toHaveCSS('border-top-width', '4px')
      })

      await test.step('APP-COMPONENT-CLASSES-032: the form’s part classes are written once per form in what the page hands its scripts', async () => {
        const marker = 'tracking-[0.0137em]'
        const fieldNames = ['name', 'vat_number', 'contact', 'email', 'phone', 'city'] as const
        await startServerWithSchema(
          {
            name: 'supplier-register',
            design: { components: { form: { parts: { input: `border-2 ${marker}` } } } },
            tables: [
              {
                id: 1,
                name: 'suppliers',
                fields: fieldNames.map((name, index) => ({
                  id: index + 1,
                  name,
                  type: 'single-line-text' as const,
                })),
                permissions: {
                  read: 'all' as const,
                  create: 'all' as const,
                  update: 'all' as const,
                },
              },
            ],
            pages: [
              clientPage('edit', '/suppliers/:id', [
                {
                  type: 'form' as const,
                  dataSource: { table: 'suppliers', mode: 'single' as const, param: 'id' },
                  action: {
                    type: 'crud' as const,
                    operation: 'update' as const,
                    table: 'suppliers',
                  },
                  fields: fieldNames.map((field) => ({ field })),
                },
              ]),
              clientPage('register', '/register', [
                {
                  type: 'sheet' as const,
                  id: 'supplier-sheet',
                  dataSource: { table: 'suppliers' },
                  title: 'Supplier',
                },
              ]),
            ],
          },
          { freshDatabase: true }
        )
        const created = await page.request.post('/api/tables/suppliers/records', {
          data: { fields: { name: 'Atelier Brun', city: 'Lyon' } },
        })
        expect(created.status()).toBe(201)
        const id = String(((await created.json()) as { id: string | number }).id)
        await page.goto(`/suppliers/${id}`)
        await expect(page.locator('input[name="city"]')).toHaveCSS('border-top-width', '2px')
        const editHtml = await (await page.request.get(`/suppliers/${id}`)).text()
        const sheetHtml = await (
          await page.request.get(`/register?record=${id}&drawer=supplier-sheet`)
        ).text()
        expect(occurrences(islandPropsOf(editHtml).join('\n'), marker), 'the edit form').toBe(1)
        expect(occurrences(islandPropsOf(sheetHtml).join('\n'), marker), 'the sheet').toBe(1)
      })

      await test.step('APP-COMPONENT-CLASSES-018: my-* on a prose part paints, and validate says nothing', async () => {
        await emptyAppTables(executeQuery)
        await expectProseShorthandPaints(page, startServerWithSchema as never, executeQuery)
      })

      await test.step('APP-COMPONENT-CLASSES-PROSE-SPACING-REGRESSION: an author spaces a prose part with my-* and is not told to rewrite it', async () => {
        const { exitCode, stderr } = await validateConfig(proseSpacingApp('my-4'))
        expect(exitCode).toBe(0)
        expect(stderr).not.toMatch(/mt-4 mb-4/)
      })
    }
  )
})

/**
 * The criterion of APP-COMPONENT-CLASSES-018, shared by its @spec and the
 * regression step. The `expect` prefix is load-bearing: the progress gate reads
 * a caller with no literal `expect…(` call as asserting nothing.
 */
const expectProseShorthandPaints = async (
  page: Page,
  startServerWithSchema: (app: never) => Promise<unknown>,
  executeQuery: (sql: string) => Promise<unknown>
): Promise<void> => {
  // GIVEN: field notes spacing their paragraphs with `my-6` on a markdown text
  // and on a rich-text record field
  const app = proseSpacingApp('my-6')

  // WHEN: the author validates them
  const result = await validateConfig(app)

  // THEN: valid, and not a word about prose spacing — the shorthand works
  expect(result.exitCode).toBe(0)
  expect(result.stderr).not.toContain('Prose spacing')
  expect(result.stderr).not.toContain('my-6')

  // WHEN: the app runs and a reader opens both surfaces
  await startServerWithSchema(app as never)
  await executeQuery(SEED_NOTE)
  for (const [path, host] of [
    ['/', '#planting-notes'],
    ['/notes/frost', '#note-body'],
  ] as const) {
    await page.goto(path)
    const paragraphs = page.locator(`${host} p`)
    await expect(paragraphs).toHaveCount(2)

    // THEN: each paragraph carries the 24px margin above and below that
    // `my-6` names — exactly what `mt-6 mb-6` would paint
    for (const paragraph of await paragraphs.all()) {
      await expect(paragraph, `${path}: my-6 paints nothing`).toHaveCSS('margin-top', '24px')
      await expect(paragraph, `${path}: my-6 paints nothing`).toHaveCSS('margin-bottom', '24px')
    }
  }
}

test.describe('US-DESIGN-COMPONENT-CLASSES-CONTENT-PARTS: vertical margin on a prose part', () => {
  test(
    'APP-COMPONENT-CLASSES-018: the my-* shorthand on a prose part paints its margin, on a markdown text and on a rich-text field, and validate says nothing about it',
    { tag: ['@spec', '@domain:design'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: field notes whose paragraph part reads `my-6`, on a markdown
      // text and on a rich-text record field
      // WHEN: the author validates them, then a reader opens both
      // THEN: no notice, and each paragraph is spaced 24px above and below
      await expectProseShorthandPaints(page, startServerWithSchema as never, executeQuery)
    }
  )

  test(
    'APP-COMPONENT-CLASSES-019: the list part of a list drawn from its children takes its classes, as it does on a list drawn from an item template',
    { tag: ['@spec', '@domain:design'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: an app directory whose rows are drawn by the author's own
      // children — a bordered card per app — under a list whose `list` part
      // stacks them in a column with a gap
      await startServerWithSchema(appsDirectory({ parts: { list: 'flex flex-col gap-2' } }))
      await executeQuery([
        "INSERT INTO apps (name) VALUES ('Invoicing')",
        "INSERT INTO apps (name) VALUES ('Recruiting')",
      ])

      // WHEN: the page loads
      await page.goto('/')
      const list = page.getByRole('list', { name: 'Apps' })
      await expect(list.getByText('Invoicing')).toBeVisible()
      await expect(list.getByText('Recruiting')).toBeVisible()

      // THEN: the list holding the rows carries the author's classes …
      await expect(list).toHaveClass(/(^|\s)flex-col(\s|$)/)
      await expect(list).toHaveClass(/(^|\s)gap-2(\s|$)/)
      // … and they paint: a column with the same gap as a plain element
      // carrying the same utilities
      expect(await computed(list, 'flex-direction')).toBe(
        await refValue(page, 'ref-flex-column', 'flex-direction')
      )
      expect(await computed(list, 'row-gap')).toBe(
        await refValue(page, 'ref-flex-column', 'row-gap')
      )

      // AND — THE CONTROL: the same list without the part renders with no class of
      // its own on the list
      await startServerWithSchema(appsDirectory(), { freshDatabase: true })
      await executeQuery("INSERT INTO apps (name) VALUES ('Invoicing')")
      await page.goto('/')
      const plain = page.getByRole('list', { name: 'Apps' })
      await expect(plain.getByText('Invoicing')).toBeVisible()
      await expect(plain).not.toHaveAttribute('class', /\S/)
    }
  )
})

test.describe('US-DESIGN-COMPONENT-CLASSES-CONTENT-PARTS: the parts a form and a menu draw outside their body', () => {
  test(
    'APP-COMPONENT-CLASSES-021: the root part of a form placed by reference lands on the element that names the form',
    { tag: ['@spec', '@domain:design'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the announcement form placed by reference beside a page form
      // posting to an endpoint; the app frames every form with a 2px border,
      // and this announcement form also takes 24px of padding of its own
      await startServerWithSchema({
        ...announcementApp({ classes: { parts: { root: 'p-6', body: 'grid gap-y-5' } } }, [
          {
            type: 'form' as const,
            endpoint: {
              url: '/api/mock/preferences',
              method: 'POST' as const,
              submitLabel: 'Save preferences',
            },
            fields: [{ field: 'nickname', control: 'text' as const, label: 'Nickname' }],
          },
        ]),
        design: { components: { form: { parts: { root: 'border-2 border-solid' } } } },
      })

      // WHEN: the page loads
      await page.goto('/')
      const forms = page.locator('[data-component-type="form"]')
      const announcement = forms.filter({ has: page.getByLabel('Headline') })
      const preferences = forms.filter({ has: page.getByLabel('Nickname') })
      await expect(announcement).toHaveCount(1)
      await expect(preferences).toHaveCount(1)

      // THEN: the app's root classes frame the referenced form at its root
      await expect(announcement).toHaveCSS('border-top-width', '2px')
      await expect(announcement).toHaveCSS('border-top-style', 'solid')

      // AND: the node's own root classes layer over them on the same element
      await expect(announcement).toHaveCSS('padding-top', '24px')

      // AND: the page form takes the app's root classes too
      await expect(preferences).toHaveCSS('border-top-width', '2px')

      // AND: the body part still lands on the <form>, not on the root
      const body = announcement.locator('form')
      await expect(body).toHaveCSS('display', 'grid')
      await expect(body).toHaveCSS('row-gap', '20px')
      await expect(body).not.toHaveCSS('padding-top', '24px')
    }
  )

  test(
    'APP-COMPONENT-CLASSES-022: the content and item parts of a navigation menu reach its open panel, though the panel is drawn outside the menu',
    { tag: ['@spec', '@domain:design'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: an agency site whose design draws every menu panel with a 2px
      // rule and each row with a 4px bar on its left, and whose header menu
      // also squares its own panel's corners
      await startServerWithSchema({
        name: 'agency-site',
        design: {
          components: {
            'navigation-menu': {
              parts: { content: 'border-2 border-solid', item: 'border-l-4 border-solid' },
            },
          },
        },
        pages: [
          homePage([
            {
              type: 'navigation-menu' as const,
              props: { 'aria-label': 'Main' },
              classes: { parts: { root: 'tracking-widest', content: 'rounded-none' } },
              navItems: [
                {
                  label: 'Services',
                  children: [
                    {
                      label: 'Managed Hosting',
                      href: '/services/hosting',
                      description: 'We run Sovrium for you',
                    },
                    {
                      label: 'Migrations',
                      href: '/services/migrations',
                      description: 'Move your existing stack to Sovrium',
                    },
                  ],
                },
                { label: 'Pricing', href: '/pricing' },
              ],
            },
          ]),
        ],
      })

      // WHEN: a visitor opens the Services panel
      await page.goto('/')
      const trigger = page.getByRole('button', { name: 'Services' })
      await trigger.click()
      await expect(trigger).toHaveAttribute('aria-expanded', 'true')
      const panel = page.locator('[data-slot="navigation-menu-content"]')
      await expect(panel).toBeVisible()

      // THEN: the panel carries the app's content classes and the node's own
      await expect(panel).toHaveCSS('border-top-width', '2px')
      await expect(panel).toHaveCSS('border-top-left-radius', '0px')

      // AND: each row in it carries the item classes
      for (const name of [/Managed Hosting/, /Migrations/]) {
        await expect(panel.getByRole('link', { name })).toHaveCSS('border-left-width', '4px')
      }

      // AND: the root classes stay on the menu's root, not on the panel
      await expect(page.locator('[data-component-type="navigation-menu"]')).toHaveClass(
        /(^|\s)tracking-widest(\s|$)/
      )
      await expect(panel).not.toHaveClass(/(^|\s)tracking-widest(\s|$)/)
    }
  )

  test(
    'APP-COMPONENT-CLASSES-023: the content and item parts of a dropdown menu reach its open panel, though the panel is drawn outside the menu',
    { tag: ['@spec', '@domain:design'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the same agency site's account menu, its panel drawn with a
      // 2px rule, each entry with a 4px bar, and this one menu's corners squared
      await startServerWithSchema({
        name: 'agency-site',
        design: {
          components: {
            'dropdown-menu': {
              parts: { content: 'border-2 border-solid', item: 'border-l-4 border-solid' },
            },
          },
        },
        pages: [
          homePage([
            {
              type: 'dropdown-menu' as const,
              triggerLabel: 'Get started',
              props: { id: 'header-cta' },
              classes: { parts: { root: 'tracking-widest', content: 'rounded-none' } },
              menuItems: [
                {
                  label: 'Start free trial',
                  action: { type: 'navigate' as const, path: '/signup' },
                },
                { label: 'Book a demo', action: { type: 'navigate' as const, path: '/demo' } },
              ],
            },
          ]),
        ],
      })

      // WHEN: a visitor opens the menu
      await page.goto('/')
      const trigger = page.locator('#header-cta')
      await expect(trigger).toBeEnabled()
      await trigger.click()
      const panel = page.locator('[data-slot="dropdown-menu-content"]')
      await expect(panel).toBeVisible()

      // THEN: the panel carries the app's content classes and the node's own
      await expect(panel).toHaveCSS('border-top-width', '2px')
      await expect(panel).toHaveCSS('border-top-left-radius', '0px')

      // AND: each entry carries the item classes
      for (const name of ['Start free trial', 'Book a demo']) {
        await expect(page.getByRole('menuitem', { name })).toHaveCSS('border-left-width', '4px')
      }

      // AND: the root classes are not on the panel
      await expect(panel).not.toHaveClass(/(^|\s)tracking-widest(\s|$)/)
    }
  )

  test(
    'APP-COMPONENT-CLASSES-024: the summary part styles the error banner of a form placed by reference',
    { tag: ['@spec', '@domain:design'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a studio's idea box, whose design draws every form summary with
      // a 4px rule, the idea box padding its own by 24px
      await startServerWithSchema({
        name: 'idea-box',
        design: { components: { form: { parts: { summary: 'border-4 border-solid' } } } },
        tables: [
          {
            id: 1,
            name: 'ideas',
            fields: [{ id: 1, name: 'message', type: 'long-text' as const, required: true }],
            permissions: { read: 'all', create: 'all' } as const,
          },
        ],
        forms: [
          {
            id: 1,
            name: 'idea',
            title: 'Share an idea',
            submitTo: { table: 'ideas' },
            onError: { type: 'message' as const, message: 'Not sent. Check the fields.' },
            fields: [
              { kind: 'table-field' as const, column: 'message', label: 'Idea', required: true },
            ],
          },
        ],
        pages: [
          homePage([
            {
              type: 'form' as const,
              formRef: 'idea',
              classes: { parts: { summary: 'p-6' } },
            },
          ]),
        ],
      })

      // WHEN: a visitor sends the idea box empty
      await page.goto('/')
      await page.getByRole('button', { name: 'Submit' }).click()

      // THEN: the banner over the fields carries the app's summary classes
      // and the idea box's own
      const banner = page.getByRole('alert').filter({ hasText: 'Not sent. Check the fields.' })
      await expect(banner).toBeVisible()
      await expect(banner).toHaveCSS('border-top-width', '4px')
      await expect(banner).toHaveCSS('padding-top', '24px')
    }
  )

  test(
    'APP-COMPONENT-CLASSES-026: the summary part styles a sign-in form’s error summary',
    { tag: ['@spec', '@domain:design'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the studio's sign-in page, in an app whose design draws every
      // form summary with a 4px rule
      await startServerWithSchema({
        name: 'idea-box',
        auth: { strategies: [{ type: 'emailAndPassword' as const }] },
        design: { components: { form: { parts: { summary: 'border-4 border-solid' } } } },
        pages: [
          {
            name: 'sign-in',
            path: '/sign-in',
            meta: { lang: 'en-US', title: 'Sign in', description: 'Sign in to the studio' },
            components: [
              {
                type: 'form' as const,
                props: { id: 'sign-in' },
                action: {
                  type: 'auth' as const,
                  method: 'login' as const,
                  strategy: 'email' as const,
                },
              },
            ],
          },
        ],
      })

      // WHEN: a visitor sends the sign-in form empty
      await page.goto('/sign-in')
      await waitForIslandReady(page, '[data-island="auth-form"]')
      const signIn = page.locator('#sign-in')
      await signIn.locator('button[type="submit"]').click()

      // THEN: its error summary carries the app's summary classes
      const summary = signIn.getByTestId('error-summary')
      await expect(summary).toBeVisible()
      await expect(summary).toHaveCSS('border-top-width', '4px')
    }
  )

  test(
    'APP-COMPONENT-CLASSES-025: a success page draws its actions as the app’s buttons, the first in the default variant and the others outlined',
    { tag: ['@spec', '@domain:design'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the idea box again, its success page offering to send another
      // idea or go home, in an app whose buttons are square and whose outlined
      // buttons carry a 4px rule
      await startServerWithSchema({
        name: 'idea-box',
        design: {
          components: {
            button: {
              parts: { root: 'rounded-none' },
              variants: { outline: { root: 'border-4 border-solid' } },
            },
          },
        },
        tables: [
          {
            id: 1,
            name: 'ideas',
            fields: [{ id: 1, name: 'message', type: 'long-text' as const, required: true }],
            permissions: { read: 'all', create: 'all' } as const,
          },
        ],
        forms: [
          {
            id: 1,
            name: 'idea',
            title: 'Share an idea',
            submitTo: { table: 'ideas' },
            onSuccess: {
              type: 'successPage' as const,
              title: 'Thanks',
              actions: [
                { label: 'Send another', action: 'reset' as const },
                { label: 'Home', action: 'navigate' as const, url: '/' },
              ],
            },
            fields: [
              { kind: 'table-field' as const, column: 'message', label: 'Idea', required: true },
            ],
          },
        ],
        pages: [homePage([{ type: 'form' as const, formRef: 'idea' }])],
      })

      // WHEN: a visitor sends an idea
      await page.goto('/')
      await page.getByLabel('Idea').fill('A quiet room for phone calls')
      await page.getByRole('button', { name: 'Submit' }).click()
      await expect(page.getByRole('heading', { name: 'Thanks' })).toBeVisible()

      // THEN: both actions are drawn as the app's buttons
      const another = page.getByRole('button', { name: 'Send another' })
      const home = page.getByRole('button', { name: 'Home' })
      await expect(another).toHaveCSS('border-top-left-radius', '0px')
      await expect(home).toHaveCSS('border-top-left-radius', '0px')

      // AND: the first is in the default variant, the second outlined
      await expect(home).toHaveCSS('border-top-width', '4px')
      await expect(another).not.toHaveCSS('border-top-width', '4px')

      // AND: they keep their behaviour: Send another brings the form back, empty
      await another.click()
      await expect(page.getByLabel('Idea')).toBeVisible()
      await expect(page.getByLabel('Idea')).toHaveValue('')
    }
  )

  test(
    'APP-COMPONENT-CLASSES-028: should give the inputs of a page form bound to a record and of the record sheet the form’s input part, as a form placed by reference has',
    { tag: ['@spec', '@domain:design'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a client book whose design draws every form input 48px tall with a
      // 2px rule and 16px text; the same client form is placed by reference, as
      // an edit page bound to a client, and as the record sheet of the client list
      await startServerWithSchema({
        name: 'client-book',
        tables: [
          {
            id: 1,
            name: 'clients',
            fields: [{ id: 1, name: 'name', type: 'single-line-text' as const }],
            permissions: { read: 'all' as const, create: 'all' as const, update: 'all' as const },
          },
        ],
        forms: [
          {
            id: 1,
            name: 'new-client',
            title: 'New client',
            path: '/new-client',
            submitTo: { table: 'clients' },
            fields: [{ kind: 'table-field' as const, column: 'name' }],
          },
        ],
        design: {
          components: { form: { parts: { input: 'h-12 border-2 text-base md:text-base' } } },
        },
        pages: [
          clientPage('formref', '/', [{ type: 'form' as const, formRef: 'new-client' }]),
          clientPage('edit', '/clients/:id', [
            {
              type: 'form' as const,
              dataSource: { table: 'clients', mode: 'single' as const, param: 'id' },
              action: { type: 'crud' as const, operation: 'update' as const, table: 'clients' },
              fields: [{ field: 'name' }],
            },
          ]),
          clientPage('book', '/book', [
            {
              type: 'button' as const,
              label: 'New client',
              action: { action: 'openSheet' as const, component: 'client-sheet' },
            },
            {
              type: 'sheet' as const,
              id: 'client-sheet',
              dataSource: { table: 'clients' },
              title: 'Client',
            },
          ]),
        ],
      })
      const created = await page.request.post('/api/tables/clients/records', {
        data: { fields: { name: 'Ada Lovelace' } },
      })
      expect(created.status()).toBe(201)
      const id = String(((await created.json()) as { id: string | number }).id)
      const nameInput = page.locator('input[name="name"]')
      const expectFormInput = async (where: string) => {
        await expect(nameInput, where).toBeVisible()
        await expect(nameInput, where).toHaveCSS('height', '48px')
        await expect(nameInput, where).toHaveCSS('border-top-width', '2px')
        await expect(nameInput, where).toHaveCSS('font-size', '16px')
      }

      // WHEN: the form placed by reference is opened
      await page.goto('/')

      // THEN: its input takes the form's input part: the control
      await expectFormInput('the form placed by reference')

      // WHEN: the edit page of Ada Lovelace is opened
      await page.goto(`/clients/${id}`)
      await expect(nameInput).toHaveValue('Ada Lovelace')

      // THEN: its input takes the same part
      await expectFormInput('the page form bound to a client')

      // WHEN: the record sheet is opened to create a client
      await page.goto('/book?record=new&drawer=client-sheet')

      // THEN: its input takes the same part
      await expectFormInput('the record sheet, creating')

      // WHEN: the record sheet is opened on Ada Lovelace
      await page.goto(`/book?record=${id}&drawer=client-sheet`)
      await expect(nameInput).toHaveValue('Ada Lovelace')

      // THEN: its input takes the same part
      await expectFormInput('the record sheet, editing')
    }
  )

  test(
    'APP-COMPONENT-CLASSES-029: should give every control of a page form bound to a record and of the record sheet the form’s input part: a long text, a number, a choice and a link to another record',
    { tag: ['@spec', '@domain:design'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a client book whose design draws every form control 2px-bordered
      // in 16px text, with a client record holding notes, a budget, a tier and
      // an account manager
      await startServerWithSchema(
        {
          name: 'client-book',
          tables: [
            {
              id: 1,
              name: 'managers',
              fields: [{ id: 1, name: 'name', type: 'single-line-text' as const }],
              permissions: { read: 'all' as const, create: 'all' as const },
            },
            {
              id: 2,
              name: 'clients',
              fields: [
                { id: 1, name: 'name', type: 'single-line-text' as const },
                { id: 2, name: 'notes', type: 'long-text' as const },
                { id: 3, name: 'budget', type: 'integer' as const },
                {
                  id: 4,
                  name: 'tier',
                  type: 'single-select' as const,
                  options: ['Bronze', 'Silver', 'Gold'],
                },
                {
                  id: 5,
                  name: 'manager',
                  type: 'relationship' as const,
                  relatedTable: 'managers',
                  relationType: 'many-to-one' as const,
                  displayField: 'name',
                },
              ],
              permissions: {
                read: 'all' as const,
                create: 'all' as const,
                update: 'all' as const,
              },
            },
          ],
          design: {
            components: { form: { parts: { input: 'border-2 text-base md:text-base' } } },
          },
          pages: [
            clientPage('edit', '/clients/:id', [
              {
                type: 'form' as const,
                dataSource: { table: 'clients', mode: 'single' as const, param: 'id' },
                action: { type: 'crud' as const, operation: 'update' as const, table: 'clients' },
                fields: [
                  { field: 'name' },
                  { field: 'notes' },
                  { field: 'budget' },
                  { field: 'tier' },
                  { field: 'manager' },
                ],
              },
            ]),
            clientPage('book', '/book', [
              {
                type: 'sheet' as const,
                id: 'client-sheet',
                dataSource: { table: 'clients' },
                title: 'Client',
              },
            ]),
          ],
        },
        { freshDatabase: true }
      )
      const manager = await page.request.post('/api/tables/managers/records', {
        data: { fields: { name: 'Grace Hopper' } },
      })
      expect(manager.status()).toBe(201)
      const managerId = ((await manager.json()) as { id: string | number }).id
      const created = await page.request.post('/api/tables/clients/records', {
        data: {
          fields: {
            name: 'Ada Lovelace',
            notes: 'Prefers invoices by post.',
            budget: 12_000,
            tier: 'Gold',
            manager: managerId,
          },
        },
      })
      expect(created.status()).toBe(201)
      const id = String(((await created.json()) as { id: string | number }).id)

      /** Each control of the form, found the way a reader finds it: by its label. */
      const controls = [
        ['the long text', page.locator('textarea[name="notes"]')],
        ['the number', page.locator('input[name="budget"]')],
        ['the choice', page.getByRole('combobox', { name: /tier/i })],
        ['the link to a manager', page.getByRole('combobox', { name: /manager/i })],
      ] as const
      const expectEveryControl = async (where: string) => {
        for (const [what, control] of controls) {
          await expect(control, `${where}: ${what}`).toBeVisible()
          await expect
            .poll(() => boxOf(control), { message: `${where}: ${what}` })
            .toEqual({ border: '2px', text: '16px' })
        }
      }

      // WHEN: the edit page of Ada Lovelace is opened
      await page.goto(`/clients/${id}`)
      await expect(page.locator('textarea[name="notes"]')).toHaveValue('Prefers invoices by post.')

      // THEN: every control takes the form's input part, not only the text input
      await expect(page.locator('input[name="name"]')).toHaveCSS('border-top-width', '2px')
      await expectEveryControl('the page form bound to a client')

      // WHEN: the record sheet is opened on Ada Lovelace
      await page.goto(`/book?record=${id}&drawer=client-sheet`)
      await expect(page.locator('textarea[name="notes"]')).toHaveValue('Prefers invoices by post.')

      // THEN: every control of the sheet takes the same part
      await expectEveryControl('the record sheet, editing')
    }
  )

  test(
    'APP-COMPONENT-CLASSES-030: should give a page form bound to a record the form’s body, label, submit, error and summary parts, as a form placed by reference has them',
    { tag: ['@spec', '@domain:design'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the client desk, whose design spaces every form's fields 22px
      // apart, sets its labels in capitals, squares its button, sets a refusal
      // at 13px and rules the summary over the fields at 4px
      await startServerWithSchema(clientDeskApp(), { freshDatabase: true })
      const created = await page.request.post('/api/tables/clients/records', {
        data: { fields: { name: 'Ada Lovelace', code: 'ADA-01' } },
      })
      expect(created.status()).toBe(201)
      const id = String(((await created.json()) as { id: string | number }).id)

      // WHEN: the client form placed by reference is sent empty
      await page.goto('/')
      const placed = page.locator('form', { has: page.getByLabel('Name') })
      await expect(placed).toBeVisible()

      // THEN: its parts take the entries: the control
      await expect(placed).toHaveCSS('row-gap', '22px')
      await expect(placed.locator('label').first()).toHaveCSS('text-transform', 'uppercase')
      await expect(placed.getByRole('button', { name: 'Submit' })).toHaveCSS(
        'border-top-left-radius',
        '0px'
      )

      // WHEN: the edit page of Ada Lovelace is opened
      await page.goto(`/clients/${id}`)
      const code = page.locator('input[name="code"]')
      await expect(code).toHaveValue('ADA-01')
      const form = page.locator('form', { has: code })

      // THEN: the form spaces its fields 22px apart
      await expect(form).toHaveCSS('row-gap', '22px')

      // AND: its labels are set in capitals
      await expect(form.locator('label').first()).toHaveCSS('text-transform', 'uppercase')

      // AND: its button is square
      const submit = form.locator('button[type="submit"]')
      await expect(submit).toBeVisible()
      await expect(submit).toHaveCSS('border-top-left-radius', '0px')

      // WHEN: the account manager saves the placeholder code the desk refuses
      await code.fill('TBD')
      await submit.click()

      // THEN: the refusal beside the code is set at 13px
      const refusal = form.locator('[data-slot="field-error"]', {
        hasText: 'Give the client a real account code.',
      })
      await expect(refusal).toBeVisible()
      await expect(refusal).toHaveCSS('font-size', '13px')

      // AND: the summary over the fields carries the 4px rule
      const summary = form.locator('[data-error-summary]')
      await expect(summary).toBeVisible()
      await expect(summary).toHaveCSS('border-top-width', '4px')
    }
  )

  test(
    'APP-COMPONENT-CLASSES-031: should give the record sheet’s form the form’s body, label and submit parts, the error part on the line beside a field a create refuses, and the summary part on the banner an edit refusal shows, one message each',
    { tag: ['@spec', '@domain:design'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the same client desk, whose client list opens each client in a
      // record sheet
      await startServerWithSchema(clientDeskApp(), { freshDatabase: true })
      const created = await page.request.post('/api/tables/clients/records', {
        data: { fields: { name: 'Grace Hopper', code: 'GRH-02' } },
      })
      expect(created.status()).toBe(201)
      const id = String(((await created.json()) as { id: string | number }).id)
      const expectSheetParts = async (where: string) => {
        const sheet = page.getByRole('dialog')
        const name = sheet.locator('input[name="name"]')
        await expect(name, where).toBeVisible()
        await expect(sheet.getByText('name', { exact: true }), `${where}: a label`).toHaveCSS(
          'text-transform',
          'uppercase'
        )
        await expect
          .poll(() => rowGapsAbove(name, '[role="dialog"]'), {
            message: `${where}: the element holding the fields`,
          })
          .toContain('22px')
        await expect(sheet.getByRole('button', { name: 'Save' }), `${where}: Save`).toHaveCSS(
          'border-top-left-radius',
          '0px'
        )
      }

      // WHEN: the sheet is opened to create a client
      await page.goto('/book?record=new&drawer=client-sheet')

      // THEN: its body, labels and Save take the form's parts
      await expectSheetParts('the record sheet, creating')

      // WHEN: the sheet is opened on Grace Hopper
      await page.goto(`/book?record=${id}&drawer=client-sheet`)
      await expect(page.getByRole('dialog').locator('input[name="code"]')).toHaveValue('GRH-02')

      // THEN: its body, labels and Save take the same parts
      await expectSheetParts('the record sheet, editing')

      // WHEN: the account manager creates a client with the placeholder code
      // the desk refuses
      const sheet = page.getByRole('dialog')
      const message = sheet.getByText('Give the client a real account code.', { exact: true })
      await page.goto('/book?record=new&drawer=client-sheet')
      await sheet.locator('input[name="name"]').fill('Katherine Johnson')
      await sheet.locator('input[name="code"]').fill('TBD')
      await sheet.getByRole('button', { name: 'Save' }).click()

      // THEN: the sheet says why once, on the line beside the code, set at 13px
      await expect(message).toHaveCount(1)
      await expect(message).toHaveCSS('font-size', '13px')
      await expect(sheet.locator('input[name="code"]')).toHaveAttribute('aria-invalid', 'true')

      // WHEN: she saves the same placeholder code on Grace Hopper
      await page.goto(`/book?record=${id}&drawer=client-sheet`)
      await expect(sheet.locator('input[name="code"]')).toHaveValue('GRH-02')
      await sheet.locator('input[name="code"]').fill('TBD')
      await sheet.getByRole('button', { name: 'Save' }).click()

      // THEN: the sheet says why once, in the banner over the fields, which
      // carries the 4px rule
      await expect(message).toHaveCount(1)
      await expect(message).toHaveCSS('border-top-width', '4px')
    }
  )

  test(
    'APP-COMPONENT-CLASSES-032: should write each of the form’s part classes once per form in what a page hands its scripts, however many fields the form holds',
    { tag: ['@spec', '@domain:design'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a supplier register whose design draws every form input with a
      // 2px rule, whose supplier record has eight fields, edited on its own page
      // and in the supplier list's record sheet
      const marker = 'tracking-[0.0137em]'
      const fieldNames = [
        'name',
        'vat_number',
        'contact',
        'email',
        'phone',
        'city',
        'country',
        'iban',
      ] as const
      await startServerWithSchema(
        {
          name: 'supplier-register',
          design: { components: { form: { parts: { input: `border-2 ${marker}` } } } },
          tables: [
            {
              id: 1,
              name: 'suppliers',
              fields: fieldNames.map((name, index) => ({
                id: index + 1,
                name,
                type: 'single-line-text' as const,
              })),
              permissions: { read: 'all' as const, create: 'all' as const, update: 'all' as const },
            },
          ],
          pages: [
            clientPage('edit', '/suppliers/:id', [
              {
                type: 'form' as const,
                dataSource: { table: 'suppliers', mode: 'single' as const, param: 'id' },
                action: {
                  type: 'crud' as const,
                  operation: 'update' as const,
                  table: 'suppliers',
                },
                fields: fieldNames.map((field) => ({ field })),
              },
            ]),
            clientPage('register', '/register', [
              {
                type: 'sheet' as const,
                id: 'supplier-sheet',
                dataSource: { table: 'suppliers' },
                title: 'Supplier',
              },
            ]),
          ],
        },
        { freshDatabase: true }
      )
      const created = await page.request.post('/api/tables/suppliers/records', {
        data: {
          fields: {
            name: 'Atelier Brun',
            vat_number: 'FR40123456789',
            contact: 'Claire Brun',
            email: 'claire@atelier-brun.example',
            phone: '+33 4 65 71 00 00',
            city: 'Lyon',
            country: 'France',
            iban: 'FR7630006000011234567890189',
          },
        },
      })
      expect(created.status()).toBe(201)
      const id = String(((await created.json()) as { id: string | number }).id)

      // WHEN: the supplier's edit page is opened in the browser
      await page.goto(`/suppliers/${id}`)

      // THEN: every one of its eight inputs takes the part: the stimulus
      for (const name of fieldNames) {
        await expect(page.locator(`input[name="${name}"]`), name).toHaveCSS(
          'border-top-width',
          '2px'
        )
      }

      // WHEN: the same page and the register's sheet are read as served
      const editHtml = await (await page.request.get(`/suppliers/${id}`)).text()
      const sheetHtml = await (
        await page.request.get(`/register?record=${id}&drawer=supplier-sheet`)
      ).text()

      // THEN: the form's script receives the input part once, not once per field
      const editProps = islandPropsOf(editHtml).join('\n')
      expect(occurrences(editProps, marker), 'the edit page form').toBe(1)

      // AND: so does the record sheet's
      const sheetProps = islandPropsOf(sheetHtml).join('\n')
      expect(occurrences(sheetProps, marker), 'the record sheet').toBe(1)
    }
  )
})
